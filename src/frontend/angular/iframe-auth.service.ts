/**
 * Angular service for iframe-based authentication with Azure AD B2C.
 *
 * Methods: login(), logout(), handleCallback(), refreshToken(), isAuthenticated()
 * - Uses postMessage for cross-origin token exchange within hidden iframes
 * - Manages tokens in sessionStorage (preferred) or localStorage (fallback)
 * - Emits auth state changes via a dedicated RxJS Subject
 */

import { Injectable, OnDestroy, EventEmitter } from '@angular/core';
import {
  Observable,
  BehaviorSubject,
  fromEvent,
  Subject,
  firstValueFrom,
  timer,
  race,
  catchError,
  throwError,
  map,
} from 'rxjs';
import { filter, first, takeUntil } from 'rxjs/operators';

// ---------- Token interfaces ----------

export interface AuthTokens {
  accessToken: string;
  idToken: string;
  refreshToken?: string;
  expiresOn: number; // epoch ms
  idTokenClaims?: IdTokenClaims;
}

export interface IdTokenClaims {
  oid: string;
  sub: string;
  name?: string;
  emails?: string[];
  given_name?: string;
  family_name?: string;
  tfp?: string; // trust framework policy (B2C)
  roles?: string[];
}

export interface AuthConfig {
  /** B2C tenant name, e.g. "contoso" in contoso.onmicrosoft.com */
  tenantName: string;
  /** Sign-up / sign-in policy (user flow) name, e.g. "B2C_1_signupsignin" */
  signInPolicy: string;
  /** Password-reset policy name */
  passwordResetPolicy?: string;
  /** Profile-editing policy name */
  editProfilePolicy?: string;
  /** Client (application) ID of the SPA app registration */
  clientId: string;
  /** B2C directory domain onmicrosoft.com suffix */
  authorityDomain?: string;
  /** Redirect URI for the main window after login (must match B2C registration) */
  redirectUri: string;
  /** Post-logout redirect URI */
  postLogoutRedirectUri: string;
  /** Silent refresh redirect URI (iframe landing page) */
  silentRefreshRedirectUri: string;
  /** OAuth 2.0 scopes, e.g. ["openid", "profile", "offline_access", "https://.../access_as_user"] */
  scopes: string[];
  /** Storage mechanism: 'sessionStorage' (default) or 'localStorage' */
  storageType?: 'sessionStorage' | 'localStorage';
}

// ---------- Storage helpers ----------

const STORAGE_KEYS = {
  ACCESS_TOKEN: 'sdd_access_token',
  ID_TOKEN: 'sdd_id_token',
  REFRESH_TOKEN: 'sdd_refresh_token',
  EXPIRES_ON: 'sdd_expires_on',
  ID_TOKEN_CLAIMS: 'sdd_id_token_claims',
} as const;

const TOKEN_ORIGIN_CHECK_WINDOW_MS = 5_000;

@Injectable({ providedIn: 'root' })
export class IframeAuthService implements OnDestroy {
  // ---- Public observables ----
  /** Emits true/false when authentication state changes */
  public onAuthStateChange = new EventEmitter<boolean>();

  // ---- Private state ----
  private config!: AuthConfig;
  private configured = false;
  private refreshInProgress = false;
  private destroy$ = new Subject<void>();

  /** Underlying BehaviorSubject so new subscribers always get the current state */
  private authStateSubject = new BehaviorSubject<boolean>(false);
  public readonly authState$ = this.authStateSubject.asObservable();

  // ---- Lifecycle ----

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  // ---- Configuration ----

  /**
   * Initialize the service with B2C configuration. Must be called once,
   * typically in an APP_INITIALIZER or your main AppComponent.
   */
  configure(authConfig: AuthConfig): void {
    this.config = {
      authorityDomain: '.onmicrosoft.com',
      ...authConfig,
    };
    this.configured = true;
  }

  // ---- Public API ----

  /**
   * Redirects the top-level window to the B2C authorize endpoint to begin
   * the sign-in flow. On return to `redirectUri`, `handleCallback()` will
   * process the authorization code or id_token fragment.
   */
  login(): void {
    this.ensureConfigured();

    const url = this.buildAuthorizeUrl(
      this.config.redirectUri,
      'id_token token',
      this.config.signInPolicy
    );
    this.fullPageRedirect(url);
  }

  /**
   * Clears local tokens and redirects to the B2C end-session endpoint.
   */
  logout(): void {
    this.clearTokens();
    this.authStateSubject.next(false);
    this.onAuthStateChange.emit(false);

    this.ensureConfigured();
    const url = this.buildLogoutUrl(this.config.postLogoutRedirectUri);
    this.fullPageRedirect(url);
  }

  /**
   * Call from your redirect URI component/page after B2C has redirected
   * the user back. Parses the hash fragment for tokens.
   */
  handleCallback(): Observable<AuthTokens> {
    this.ensureConfigured();

    // B2C returns tokens in the URL hash when using response_mode=fragment
    const hashParams = new URLSearchParams(
      window.location.hash.substring(1) // remove leading #
    );

    if (hashParams.has('access_token')) {
      const tokens = this.parseTokenResponse(hashParams);
      this.storeTokens(tokens);
      this.authStateSubject.next(true);
      this.onAuthStateChange.emit(true);
      return new Observable<AuthTokens>((subscriber) => {
        subscriber.next(tokens);
        subscriber.complete();
      });
    }

    // If there's an error
    if (hashParams.has('error')) {
      const errorDesc =
        hashParams.get('error_description') ?? hashParams.get('error') ?? 'unknown';
      console.error('[IframeAuthService] B2C callback error:', errorDesc);
      return throwError(() => new Error(errorDesc));
    }

    // No tokens and no error — maybe code flow
    return throwError(() => new Error('No tokens found in callback URL'));
  }

  /**
   * Attempts a silent token refresh by loading the B2C authorize endpoint
   * in a hidden iframe with `prompt=none`. Communicates via postMessage.
   *
   * Returns the new access token or null if refresh failed.
   */
  refreshToken(): Observable<string | null> {
    this.ensureConfigured();

    // Prevent concurrent refresh attempts
    if (this.refreshInProgress) {
      return new Observable<string | null>((subscriber) => {
        subscriber.next(null);
        subscriber.complete();
      });
    }

    this.refreshInProgress = true;

    // We return an Observable that sets up the iframe and listens for the result
    return new Observable<string | null>((subscriber) => {
      const iframe = document.createElement('iframe');
      iframe.style.display = 'none';
      iframe.sandbox.add('allow-scripts', 'allow-same-origin', 'allow-forms');
      iframe.src = this.buildAuthorizeUrl(
        this.config.silentRefreshRedirectUri,
        'id_token token',
        this.config.signInPolicy,
        'none' // prompt=none so no user interaction
      );

      // Listen for the postMessage from the silent-refresh landing page
      const message$ = fromEvent<MessageEvent>(window, 'message').pipe(
        filter(
          (event) =>
            event.origin === this.getAuthorityOrigin() &&
            event.data?.type === 'sdd-silent-refresh-token'
        ),
        first(),
        takeUntil(timer(TOKEN_ORIGIN_CHECK_WINDOW_MS))
      );

      // Timeout after 30 seconds
      const timeout$ = timer(30_000).pipe(
        map(() => ({ data: { error: 'timeout' } } as MessageEvent))
      );

      race(message$, timeout$)
        .pipe(first())
        .subscribe({
          next: (event: MessageEvent) => {
            document.body.removeChild(iframe);
            this.refreshInProgress = false;

            if (event.data?.access_token) {
              const tokens = this.parseTokenResponse(
                new URLSearchParams(event.data)
              );
              this.storeTokens(tokens);
              this.authStateSubject.next(true);
              subscriber.next(tokens.accessToken);
            } else {
              subscriber.next(null);
            }
            subscriber.complete();
          },
          error: (err: unknown) => {
            document.body.removeChild(iframe);
            this.refreshInProgress = false;
            subscriber.next(null);
            subscriber.complete();
          },
        });

      document.body.appendChild(iframe);
    });
  }

  /**
   * Returns true if the user currently holds a non-expired access token.
   */
  isAuthenticated(): boolean {
    const token = this.getAccessToken();
    const expiresOn = this.getExpiresOn();
    if (!token || !expiresOn) {
      return false;
    }
    // Consider the token expired 60 seconds before the actual expiry to allow
    // for clock skew and network latency
    return Date.now() + 60_000 < expiresOn;
  }

  // ---- Token accessors ----

  getAccessToken(): string | null {
    return this.storage().getItem(STORAGE_KEYS.ACCESS_TOKEN);
  }

  getIdToken(): string | null {
    return this.storage().getItem(STORAGE_KEYS.ID_TOKEN);
  }

  getIdTokenClaims(): IdTokenClaims | null {
    const raw = this.storage().getItem(STORAGE_KEYS.ID_TOKEN_CLAIMS);
    return raw ? (JSON.parse(raw) as IdTokenClaims) : null;
  }

  // ---- Internal helpers ----

  private ensureConfigured(): void {
    if (!this.configured) {
      throw new Error(
        '[IframeAuthService] Not configured. Call configure() first.'
      );
    }
  }

  private storage(): Storage {
    const type = this.config.storageType ?? 'sessionStorage';
    return type === 'localStorage' ? localStorage : sessionStorage;
  }

  private getExpiresOn(): number | null {
    const val = this.storage().getItem(STORAGE_KEYS.EXPIRES_ON);
    return val ? parseInt(val, 10) : null;
  }

  private buildAuthorizeUrl(
    redirectUri: string,
    responseType: string,
    policy: string,
    prompt?: string
  ): string {
    const params = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: redirectUri,
      response_type: responseType,
      scope: this.config.scopes.join(' '),
      response_mode: 'fragment',
      nonce: this.generateNonce(),
      state: this.generateState(),
      p: policy,
    });

    if (prompt) {
      params.set('prompt', prompt);
    }

    return `${this.getAuthorityOrigin()}/${this.config.tenantName}${
      this.config.authorityDomain
    }/oauth2/v2.0/authorize?${params.toString()}`;
  }

  private buildLogoutUrl(postLogoutRedirectUri: string): string {
    const params = new URLSearchParams({
      post_logout_redirect_uri: postLogoutRedirectUri,
      client_id: this.config.clientId,
    });

    return `${this.getAuthorityOrigin()}/${this.config.tenantName}${
      this.config.authorityDomain
    }/oauth2/v2.0/logout?${params.toString()}`;
  }

  /**
   * B2C authority origin – can be overridden via config if you use a custom domain.
   */
  private getAuthorityOrigin(): string {
    return `https://${this.config.tenantName}.b2clogin.com`;
  }

  private generateNonce(): string {
    return this.randomString(32);
  }

  private generateState(): string {
    return this.randomString(32);
  }

  private randomString(length: number): string {
    const chars =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    const arr = new Uint8Array(length);
    crypto.getRandomValues(arr);
    return Array.from(arr, (byte) => chars[byte % chars.length]).join('');
  }

  /**
   * Parses the raw URL hash/search params into an AuthTokens object.
   */
  private parseTokenResponse(params: URLSearchParams): AuthTokens {
    const accessToken = params.get('access_token')!;
    const idToken = params.get('id_token')!;
    const refreshToken = params.get('refresh_token') ?? undefined;
    const expiresIn = parseInt(params.get('expires_in') ?? '3600', 10);
    const expiresOn = Date.now() + expiresIn * 1000;

    // Decode the id_token payload (middle section) for claims
    let idTokenClaims: IdTokenClaims | undefined;
    try {
      const payload = idToken.split('.')[1];
      const decoded = JSON.parse(atob(payload)) as IdTokenClaims;
      idTokenClaims = decoded;
    } catch {
      console.warn('[IframeAuthService] Failed to decode id_token claims');
    }

    return { accessToken, idToken, refreshToken, expiresOn, idTokenClaims };
  }

  /**
   * Stores tokens in the configured storage backend.
   */
  private storeTokens(tokens: AuthTokens): void {
    const storage = this.storage();
    storage.setItem(STORAGE_KEYS.ACCESS_TOKEN, tokens.accessToken);
    storage.setItem(STORAGE_KEYS.ID_TOKEN, tokens.idToken);
    if (tokens.refreshToken) {
      storage.setItem(STORAGE_KEYS.REFRESH_TOKEN, tokens.refreshToken);
    }
    storage.setItem(STORAGE_KEYS.EXPIRES_ON, tokens.expiresOn.toString());
    if (tokens.idTokenClaims) {
      storage.setItem(
        STORAGE_KEYS.ID_TOKEN_CLAIMS,
        JSON.stringify(tokens.idTokenClaims)
      );
    }
  }

  /**
   * Removes all auth-related items from storage.
   */
  private clearTokens(): void {
    const storage = this.storage();
    Object.values(STORAGE_KEYS).forEach((key) => storage.removeItem(key));
  }

  /**
   * Performs a full-page redirect (not suitable for all scenarios but the
   * simplest way to interact with B2C for login/logout flows).
   */
  private fullPageRedirect(url: string): void {
    window.location.assign(url);
  }
}
