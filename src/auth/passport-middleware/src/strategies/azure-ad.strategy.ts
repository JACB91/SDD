/**
 * @fileoverview Azure AD Bearer Strategy for API Token Validation
 *
 * Implements JWT bearer token validation against Azure AD / Azure AD B2C.
 * Used to protect API endpoints by validating access tokens from
 * authenticated users. Supports JWKS key rotation for security.
 *
 * @module strategies/azure-ad.strategy
 */

import * as passport from 'passport';
import { BearerStrategy, IBearerStrategyOption, ITokenPayload } from 'passport-azure-ad';
import { VerifyCallback } from 'passport-azure-ad';

// ---------------------------------------------------------------------------
// Type Definitions
// ---------------------------------------------------------------------------

/**
 * Configuration options for the Azure AD Bearer strategy.
 */
export interface AzureAdStrategyOptions {
  /** Azure AD / B2C tenant ID or tenant domain */
  tenantId: string;
  /** Application (client) ID registered in Azure AD / B2C */
  clientId: string;
  /** Audience claim to validate (usually the API's Application ID URI) */
  audience: string;
  /** Policy name for B2C (e.g., B2C_1A_SignUpOrSignin) */
  policyName?: string;
  /** Whether to use B2C endpoints (default: false for Azure AD, true for B2C) */
  isB2C?: boolean;
  /** Instance URL (default: https://login.microsoftonline.com) */
  instance?: string;
  /** Custom scope to validate */
  scope?: string[];
  /** Allowed clock skew in seconds for token validation (default: 300 = 5 min) */
  clockSkew?: number;
  /** Whether to validate the issuer claim */
  validateIssuer?: boolean;
  /** Log level for debugging */
  loggingLevel?: 'error' | 'warn' | 'info' | 'debug';
  /** Custom logging function */
  loggingNoPII?: boolean;
}

/**
 * Normalized user object from Azure AD JWT validation.
 */
export interface AzureAdUser {
  /** Object ID from Azure AD (oid claim) */
  id: string;
  /** Subject identifier (sub claim) */
  subject: string;
  /** Email address (if present in token) */
  email: string | null;
  /** Display name */
  displayName: string | null;
  /** Given name */
  givenName: string | null;
  /** Family name */
  familyName: string | null;
  /** User principal name */
  upn: string | null;
  /** Tenant ID */
  tenantId: string;
  /** Identity provider (from idp claim) */
  identityProvider: string | null;
  /** Token issuer */
  issuer: string;
  /** Token scopes */
  scopes: string[];
  /** Token expiration timestamp */
  exp: number;
  /** Token issued-at timestamp */
  iat: number;
  /** Application roles assigned */
  roles: string[];
  /** Raw token payload for extensibility */
  rawToken: ITokenPayload;
}

// ---------------------------------------------------------------------------
// Strategy Implementation
// ---------------------------------------------------------------------------

/**
 * Validates the token issuer against the expected Azure AD / B2C tenant.
 *
 * @param issuer - The issuer claim from the JWT
 * @param tenantId - Expected tenant ID
 * @param policyName - Optional B2C policy name
 * @param isB2C - Whether this is a B2C tenant
 * @returns True if the issuer is valid
 */
function validateIssuerClaim(
  issuer: string,
  tenantId: string,
  policyName?: string,
  isB2C = false,
): boolean {
  if (!issuer) {
    return false;
  }

  // Normalize: remove trailing slash
  const normalizedIssuer = issuer.endsWith('/') ? issuer.slice(0, -1) : issuer;

  if (isB2C) {
    // B2C issuer format: https://<tenant>.b2clogin.com/<tenant-guid>/v2.0/
    // or: https://login.microsoftonline.com/<tenant-guid>/v2.0/
    const b2cPatterns = [
      `https://${tenantId}.b2clogin.com`,
      `https://login.microsoftonline.com/${tenantId}/v2.0`,
      `https://login.microsoftonline.com/tfp/${tenantId}/${policyName ?? ''}/v2.0`,
    ];

    for (const pattern of b2cPatterns) {
      if (normalizedIssuer.includes(pattern)) {
        return true;
      }
    }
    return false;
  }

  // Azure AD issuer format: https://login.microsoftonline.com/<tenant-id>/v2.0
  // or: https://sts.windows.net/<tenant-id>/
  const aadPatterns = [
    `https://login.microsoftonline.com/${tenantId}`,
    `https://sts.windows.net/${tenantId}`,
  ];

  return aadPatterns.some((pattern) => normalizedIssuer.includes(pattern));
}

/**
 * Extracts and normalizes scopes from the Azure AD token.
 *
 * @param token - Decoded Azure AD token payload
 * @returns Array of scope strings
 */
function extractScopes(token: ITokenPayload): string[] {
  const scp = token['scp'] as string | undefined;
  if (scp) {
    return scp.split(' ').filter(Boolean);
  }

  // Check for 'roles' claim (app roles)
  const roles = token['roles'] as string[] | string | undefined;
  if (Array.isArray(roles)) {
    return roles;
  }
  if (typeof roles === 'string') {
    return [roles];
  }

  return [];
}

/**
 * Extracts application roles from the token.
 *
 * @param token - Decoded Azure AD token payload
 * @returns Array of role strings
 */
function extractRoles(token: ITokenPayload): string[] {
  const roles = token['roles'] as string[] | string | undefined;
  if (Array.isArray(roles)) {
    return roles;
  }
  if (typeof roles === 'string') {
    return [roles];
  }
  return [];
}

/**
 * Parses the Azure AD JWT payload into a normalized user object.
 *
 * @param token - The decoded Azure AD token payload
 * @param done - Verified callback
 */
function parseAzureAdToken(token: ITokenPayload, done: VerifyCallback): void {
  try {
    const user: AzureAdUser = {
      id: String(token['oid'] ?? token['sub'] ?? ''),
      subject: String(token['sub'] ?? token['oid'] ?? ''),
      email: (token['email'] as string) ?? (token['emails'] as string[])?.[0] ?? null,
      displayName: (token['name'] as string) ?? null,
      givenName: (token['given_name'] as string) ?? null,
      familyName: (token['family_name'] as string) ?? null,
      upn: (token['upn'] as string) ?? (token['preferred_username'] as string) ?? null,
      tenantId: String(token['tid'] ?? ''),
      identityProvider: (token['idp'] as string) ?? null,
      issuer: String(token['iss'] ?? ''),
      scopes: extractScopes(token),
      exp: Number(token['exp'] ?? 0),
      iat: Number(token['iat'] ?? 0),
      roles: extractRoles(token),
      rawToken: token,
    };

    done(null, user, token);
  } catch (error) {
    done(
      error instanceof Error ? error : new Error('Failed to parse Azure AD token'),
      null,
      undefined,
    );
  }
}

// ---------------------------------------------------------------------------
// Strategy Factory
// ---------------------------------------------------------------------------

/**
 * Create a Passport Azure AD Bearer strategy instance.
 *
 * Usage:
 * ```
 * const azureAdStrategy = createAzureAdStrategy({
 *   tenantId: 'yourtenant.onmicrosoft.com',
 *   clientId: '00000000-0000-0000-0000-000000000000',
 *   audience: 'https://yourtenant.onmicrosoft.com/sdd-api',
 *   isB2C: true,
 *   policyName: 'B2C_1A_SignUpOrSignin',
 * });
 * passport.use('azure-ad', azureAdStrategy);
 * ```
 *
 * @param options - Azure AD strategy configuration
 * @returns Configured Passport Azure AD Bearer strategy
 */
export function createAzureAdStrategy(
  options: AzureAdStrategyOptions,
): passport.Strategy {
  const {
    tenantId,
    clientId,
    audience,
    policyName,
    isB2C = false,
    instance = 'https://login.microsoftonline.com',
    scope,
    clockSkew = 300,
    validateIssuer = true,
    loggingLevel = 'warn',
    loggingNoPII = true,
  } = options;

  const strategyOptions: IBearerStrategyOption = {
    identityMetadata: isB2C
      ? `https://${tenantId}.b2clogin.com/${tenantId}/${policyName ?? 'B2C_1A_SignUpOrSignin'}/v2.0/.well-known/openid-configuration`
      : `${instance}/${tenantId}/v2.0/.well-known/openid-configuration`,
    clientID: clientId,
    audience: audience,
    issuer: isB2C
      ? `https://${tenantId}.b2clogin.com/${tenantId}/v2.0/`
      : `${instance}/${tenantId}/v2.0`,
    validateIssuer,
    passReqToCallback: false,
    allowMultiAudiencesInToken: false,
    scope: scope ?? ['access_as_user'],
    clockSkew,
    loggingLevel,
    loggingNoPII,
    isB2C,
    policyName,
  };

  return new BearerStrategy(strategyOptions, (token: ITokenPayload, done: VerifyCallback) => {
    // Validate issuer if enabled
    if (validateIssuer) {
      const tokenIssuer = String(token['iss'] ?? '');
      if (!validateIssuerClaim(tokenIssuer, tenantId, policyName, isB2C)) {
        done(
          new Error(`Invalid token issuer: expected tenant ${tenantId}, got ${tokenIssuer}`),
          null,
          undefined,
        );
        return;
      }
    }

    // Validate audience
    const tokenAud = token['aud'] as string | string[] | undefined;
    if (tokenAud) {
      const audArray = Array.isArray(tokenAud) ? tokenAud : [tokenAud];
      if (!audArray.includes(audience)) {
        done(
          new Error(`Invalid token audience: expected ${audience}, got ${tokenAud}`),
          null,
          undefined,
        );
        return;
      }
    }

    // Parse and return user
    parseAzureAdToken(token, done);
  });
}

/**
 * NestJS-compatible Passport Azure AD Bearer strategy class.
 *
 * Usage:
 * ```
 * @Injectable()
 * class AzureAdAuthGuard extends AuthGuard('azure-ad') {}
 * ```
 */
export class SddAzureAdStrategy extends BearerStrategy {
  private readonly strategyOptions: AzureAdStrategyOptions;

  constructor(options: AzureAdStrategyOptions) {
    const {
      tenantId,
      clientId,
      audience,
      policyName,
      isB2C = false,
      instance = 'https://login.microsoftonline.com',
      scope,
      clockSkew = 300,
      validateIssuer = true,
      loggingLevel = 'warn',
      loggingNoPII = true,
    } = options;

    const strategyOptions: IBearerStrategyOption = {
      identityMetadata: isB2C
        ? `https://${tenantId}.b2clogin.com/${tenantId}/${policyName ?? 'B2C_1A_SignUpOrSignin'}/v2.0/.well-known/openid-configuration`
        : `${instance}/${tenantId}/v2.0/.well-known/openid-configuration`,
      clientID: clientId,
      audience: audience,
      issuer: isB2C
        ? `https://${tenantId}.b2clogin.com/${tenantId}/v2.0/`
        : `${instance}/${tenantId}/v2.0`,
      validateIssuer,
      passReqToCallback: false,
      allowMultiAudiencesInToken: false,
      scope: scope ?? ['access_as_user'],
      clockSkew,
      loggingLevel,
      loggingNoPII,
      isB2C,
      policyName,
    };

    super(strategyOptions, (token: ITokenPayload, done: VerifyCallback) => {
      // Validate issuer
      if (validateIssuer) {
        const tokenIssuer = String(token['iss'] ?? '');
        if (!validateIssuerClaim(tokenIssuer, tenantId, policyName, isB2C)) {
          done(
            new Error(`Invalid token issuer: expected tenant ${tenantId}, got ${tokenIssuer}`),
            null,
            undefined,
          );
          return;
        }
      }

      // Validate audience
      const tokenAud = token['aud'] as string | string[] | undefined;
      if (tokenAud) {
        const audArray = Array.isArray(tokenAud) ? tokenAud : [tokenAud];
        if (!audArray.includes(audience)) {
          done(
            new Error(`Invalid token audience: expected ${audience}, got ${tokenAud}`),
            null,
            undefined,
          );
          return;
        }
      }

      parseAzureAdToken(token, done);
    });

    this.strategyOptions = options;
  }

  /**
   * Get the name of the strategy.
   */
  get name(): string {
    return 'azure-ad';
  }

  /**
   * Override authenticate for request logging.
   */
  override authenticate(req: Express.Request, options?: Record<string, unknown>): void {
    const startTime = Date.now();

    const originalSuccess = this.success;
    this.success = (user: unknown, info?: unknown) => {
      const duration = Date.now() - startTime;
      if (process.env['NODE_ENV'] !== 'production') {
        console.debug(`[AzureAD] Token validation succeeded in ${duration}ms`);
      }
      if (originalSuccess) {
        originalSuccess.call(this, user, info);
      }
    };

    const originalFail = this.fail;
    this.fail = (challenge: unknown, status?: number) => {
      const duration = Date.now() - startTime;
      console.warn(`[AzureAD] Token validation failed after ${duration}ms`, {
        status,
        challenge,
      });
      if (originalFail) {
        originalFail.call(this, challenge, status);
      }
    };

    super.authenticate(req, options);
  }
}

export default createAzureAdStrategy;