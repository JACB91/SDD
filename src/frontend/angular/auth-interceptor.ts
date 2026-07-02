/**
 * HTTP Interceptor for Angular 15+
 * - Auto-attaches Bearer token from session/localStorage
 * - Handles 401 responses with silent refresh, redirects to B2C login on failure
 * - Skips interceptor for auth endpoints
 * - Retry logic with exponential backoff
 */

import { Injectable } from '@angular/core';
import {
  HttpInterceptor,
  HttpRequest,
  HttpHandler,
  HttpEvent,
  HttpErrorResponse,
  HttpHeaders,
} from '@angular/common/http';
import { Observable, throwError, BehaviorSubject, of } from 'rxjs';
import { catchError, switchMap, filter, take, retryWhen, delay, scan } from 'rxjs/operators';
import { IframeAuthService } from './iframe-auth.service';

/** URLs that should not have the auth token attached */
const AUTH_EXCLUDED_URLS: string[] = [
  '/.auth/login/aad',
  '/.auth/logout',
  '/oauth2',
  '/saml',
  '/acs',
  '/silent-refresh',
  '/token',
  '/assets/',
  '/api/public/',
];

/** Maximum number of retries for failed requests */
const MAX_RETRIES = 3;
/** Base delay in ms for exponential backoff */
const BASE_RETRY_DELAY_MS = 1000;

@Injectable({ providedIn: 'root' })
export class AuthInterceptor implements HttpInterceptor {
  /** Prevents multiple concurrent silent refresh attempts */
  private isRefreshing = false;
  /** Queues requests that arrive while a refresh is in progress */
  private refreshTokenSubject = new BehaviorSubject<string | null>(null);

  constructor(private authService: IframeAuthService) {}

  intercept(
    req: HttpRequest<unknown>,
    next: HttpHandler
  ): Observable<HttpEvent<unknown>> {
    // Skip interceptor for auth-excluded URLs
    if (this.isAuthExcludedUrl(req.url)) {
      return next.handle(req);
    }

    // Clone and attach token if available
    const token = this.authService.getAccessToken();
    let authReq = req;

    if (token) {
      authReq = this.addToken(req, token);
    }

    return next.handle(authReq).pipe(
      retryWhen((errors) =>
        errors.pipe(
          scan((retryCount, error: HttpErrorResponse) => {
            // Only retry on 5xx or network errors, not 4xx (except 401 handled below)
            if (error.status === 401 || error.status === 403) {
              throw error;
            }
            if (retryCount >= MAX_RETRIES) {
              throw error;
            }
            return retryCount + 1;
          }, 0),
          delay((retryCount) => BASE_RETRY_DELAY_MS * Math.pow(2, retryCount))
        )
      ),
      catchError((error: HttpErrorResponse) => {
        if (error.status === 401) {
          return this.handle401Error(authReq, next);
        }
        return throwError(() => error);
      })
    );
  }

  /**
   * Determines if a URL should be excluded from token injection.
   */
  private isAuthExcludedUrl(url: string): boolean {
    return AUTH_EXCLUDED_URLS.some((excluded) => url.includes(excluded));
  }

  /**
   * Adds the Bearer token to the request headers.
   */
  private addToken(
    req: HttpRequest<unknown>,
    token: string
  ): HttpRequest<unknown> {
    return req.clone({
      headers: req.headers.set('Authorization', `Bearer ${token}`),
    });
  }

  /**
   * Handles a 401 error by attempting a silent token refresh.
   * If the refresh fails, redirect the user to the B2C login flow.
   */
  private handle401Error(
    req: HttpRequest<unknown>,
    next: HttpHandler
  ): Observable<HttpEvent<unknown>> {
    // If a refresh is already in progress, queue this request
    if (this.isRefreshing) {
      return this.refreshTokenSubject.pipe(
        filter((token) => token !== null),
        take(1),
        switchMap((newToken) => {
          return next.handle(this.addToken(req, newToken));
        })
      );
    }

    this.isRefreshing = true;
    this.refreshTokenSubject.next(null);

    return this.authService.refreshToken().pipe(
      switchMap((newToken: string | null) => {
        this.isRefreshing = false;
        if (newToken) {
          this.refreshTokenSubject.next(newToken);
          return next.handle(this.addToken(req, newToken));
        }
        // Refresh failed — redirect to login
        this.refreshTokenSubject.next('');
        this.authService.login();
        return throwError(
          () => new Error('Session expired. Redirecting to login...')
        );
      }),
      catchError((refreshError: unknown) => {
        this.isRefreshing = false;
        this.refreshTokenSubject.next('');
        this.authService.login();
        return throwError(() => refreshError);
      })
    );
  }
}
