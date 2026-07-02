/**
 * SAML Auth Guard — NestJS implementation.
 *
 * Protects routes by triggering the Passport-SAML authentication flow.
 * If the user is not authenticated, initiates the SAML redirect to B2C.
 * Handles the ACS callback where B2C returns the SAML response.
 *
 * Usage:
 *   @UseGuards(SamlAuthGuard)
 *   @Get('protected')
 *   getProtectedData() {}
 */

import {
  Injectable,
  CanActivate,
  ExecutionContext,
  Inject,
  Optional,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { Request, Response } from 'express';
import { Observable } from 'rxjs';

/**
 * Decorator metadata key for marking routes as public (skip SAML auth).
 */
export const IS_PUBLIC_KEY = 'isPublic';

// ------------------------------------------------------------------
// Guard
// ------------------------------------------------------------------

@Injectable()
export class SamlAuthGuard extends AuthGuard('saml') implements CanActivate {
  private readonly logger = new Logger(SamlAuthGuard.name);

  constructor(
    @Optional() private readonly reflector?: Reflector,
  ) {
    super();
  }

  /**
   * Determines if the current request is authenticated via SAML.
   * If not authenticated and the request is hitting the ACS callback
   * path, it delegates to Passport-SAML to process the assertion.
   */
  canActivate(
    context: ExecutionContext,
  ): boolean | Promise<boolean> | Observable<boolean> {
    // Check for @Public() decorator to skip authentication
    const isPublic = this.reflector?.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();

    // If the request is to the ACS endpoint, let Passport-SAML process the
    // SAML assertion (POST body will contain SAMLResponse)
    if (this.isAcsCallback(request)) {
      return this.handleAcsCallback(request, response);
    }

    // --- Standard route protection ---
    return super.canActivate(context) as Promise<boolean>;
  }

  /**
   * Override handleRequest to customize error handling.
   * If Passport-SAML cannot authenticate the user for a protected route,
   * initiate the SAML login flow.
   */
  handleRequest<TUser = any>(
    err: any,
    user: TUser | false,
    info: any,
    context: ExecutionContext,
    status?: any,
  ): TUser {
    if (err || !user) {
      const request = context.switchToHttp().getRequest<Request>();
      const response = context.switchToHttp().getResponse<Response>();

      // If this is the ACS callback, authentication failed
      if (this.isAcsCallback(request)) {
        throw err || new Error('SAML authentication failed');
      }

      // For any other protected route, initiate SAML login
      this.initiateSamlLogin(request, response);
      throw err || new Error('Redirecting to SAML identity provider');
    }

    return user as TUser;
  }

  // ---------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------

  /**
   * Handles the SAML ACS callback endpoint.
   * Passport-SAML auto-processes the SAMLResponse POST body and
   * calls the verify callback registered in the strategy.
   */
  private async handleAcsCallback(
    req: Request,
    res: Response,
  ): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      // Wrap the Passport authenticate call
      const authenticate = require('passport').authenticate('saml', {
        failureRedirect: '/auth/login?error=saml_failed',
        failureMessage: true,
      });

      authenticate(req, res, (err: any) => {
        if (err) {
          this.logger.error('SAML ACS callback error', err);
          reject(err);
          return;
        }

        // After successful SAML login, the user is attached to req.user
        // by Passport. We can now redirect to the originally requested URL
        const relayState = req.body?.RelayState ?? '/';
        res.redirect(relayState);
        resolve(true);
      });
    });
  }

  /**
   * Initiates the SAML login flow by delegating to Passport-SAML,
   * which generates the AuthnRequest and redirects the browser to B2C.
   */
  private initiateSamlLogin(req: Request, res: Response): void {
    const authenticate = require('passport').authenticate('saml', {
      // Additional SAML request options
      additionalParams: {
        // B2C custom policy name can be passed here
      },
    });

    try {
      authenticate(req, res, () => {
        // Passport will have already redirected; this callback is
        // a no-op for the redirect case.
      });
    } catch (err) {
      this.logger.error('Failed to initiate SAML login', err);
    }
  }

  /**
   * Checks if the current request is to the SAML ACS callback endpoint.
   */
  private isAcsCallback(req: Request): boolean {
    const path = req.path ?? '';
    const method = req.method ?? '';

    // ACS callback accepts POST from B2C with the SAMLResponse
    return (
      method.toUpperCase() === 'POST' &&
      (path.includes('/auth/acs') ||
        path.includes('/auth/callback') ||
        path.includes('/saml/callback'))
    );
  }
}