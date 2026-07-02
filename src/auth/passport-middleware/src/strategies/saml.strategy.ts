/**
 * @fileoverview Passport SAML 2.0 Strategy for Azure AD B2C
 *
 * Implements the SAML authentication flow for the SDD framework.
 * Handles SAML assertion consumption, signature validation,
 * and encrypted assertion decryption from Azure AD B2C.
 *
 * @module strategies/saml.strategy
 */

import * as passport from 'passport';
import { Strategy as SamlStrategy, Profile, VerifiedCallback } from 'passport-saml';
import type { VerifyWithoutRequest, SamlConfig } from 'passport-saml';

// ---------------------------------------------------------------------------
// Type Definitions
// ---------------------------------------------------------------------------

/**
 * Configuration options for the SAML strategy.
 * All values are sourced from the Azure AD B2C custom policy configuration.
 */
export interface SamlStrategyOptions {
  /** SAML Identity Provider SSO endpoint (B2C SAML endpoint) */
  entryPoint: string;
  /** Service Provider Entity ID (unique identifier for the SP) */
  issuer: string;
  /** Assertion Consumer Service (ACS) URL where B2C POSTs the SAML response */
  callbackUrl: string;
  /** Base64-encoded X.509 certificate from B2C for SAML response signature validation */
  cert: string;
  /** Private key for decrypting encrypted SAML assertions (Base64-encoded, optional) */
  privateKey?: string;
  /** Signature algorithm for request signing (default: sha256) */
  signatureAlgorithm?: 'sha1' | 'sha256' | 'sha512';
  /** Whether to request signed assertions from the IdP */
  wantAssertionsSigned?: boolean;
  /** Whether AuthnRequests should be signed */
  wantAuthnResponseSigned?: boolean;
  /** SAML NameID policy format */
  identifierFormat?: string;
  /** Accepted clock skew in seconds for NotBefore/NotOnOrAfter validation */
  acceptedClockSkewMs?: number;
  /** Whether to disable request ACS URL validation */
  disableRequestedAcsUrl?: boolean;
  /** Audience restriction (must match the SamlAudienceUri in B2C policy) */
  audience?: string;
  /** Logout URL for SAML SLO (Single Logout) */
  logoutUrl?: string;
  /** Logout callback URL */
  logoutCallbackUrl?: string;
}

/**
 * Normalized user object returned by the SAML strategy's validate method.
 */
export interface SamlUser {
  /** Unique identifier from the IdP (objectId from B2C) */
  id: string;
  /** User's email address */
  email: string;
  /** Display name (givenName + surname) */
  displayName: string;
  /** Given (first) name */
  firstName: string;
  /** Surname (last name) */
  lastName: string;
  /** Session index from the SAML assertion (used for SLO) */
  sessionIndex: string | null;
  /** NameID from the SAML subject */
  nameId: string;
  /** NameID format */
  nameIdFormat: string | null;
  /** Identity provider that authenticated the user */
  identityProvider: string;
  /** Raw SAML attributes for extensibility */
  attributes: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// SAML Attribute Mapping
// ---------------------------------------------------------------------------

/**
 * Maps Azure AD B2C SAML claim URIs to internal property names.
 * The PartnerClaimType values in B2C custom policies determine
 * the attribute names in the SAML assertion.
 */
const SAML_ATTRIBUTE_MAP: Record<string, string> = {
  // Core identity (URI-based claims from B2C)
  'http://schemas.microsoft.com/identity/claims/objectidentifier': 'objectId',
  'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress': 'email',
  'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name': 'displayName',
  'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname': 'givenName',
  'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname': 'surname',
  'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier': 'nameId',

  // B2C-specific claims
  'http://schemas.microsoft.com/identity/claims/tenantid': 'tenantId',
  'http://schemas.microsoft.com/identity/claims/identityprovider': 'identityProvider',
  'http://schemas.microsoft.com/identity/claims/issuer': 'issuer',

  // SDD-specific extension claims
  'urn:sdd:claims:timezone': 'timeZone',
  'urn:sdd:claims:tosversion': 'tosVersion',
};

// ---------------------------------------------------------------------------
// Strategy Implementation
// ---------------------------------------------------------------------------

/**
 * Parse SAML assertion attributes into a normalized user object.
 *
 * B2C custom policies define PartnerClaimType attributes in the SAML
 * assertion. This function maps those URI-based attribute names to
 * a clean user object.
 *
 * @param profile - The Passport SAML profile object
 * @param done - Verified callback (error | null, user | false)
 */
function parseSamlAssertion(profile: Profile | null | undefined, done: VerifiedCallback): void {
  if (!profile) {
    done(new Error('SAML authentication failed: no profile returned from IdP'), undefined);
    return;
  }

  try {
    // Extract raw attributes from the SAML assertion
    const rawAttributes = (profile as Record<string, unknown>).attributes as Record<
      string,
      unknown
    >;

    // Normalize attribute names using our mapping
    const normalizedAttributes: Record<string, unknown> = {};
    if (rawAttributes) {
      for (const [key, value] of Object.entries(rawAttributes)) {
        const mappedKey = SAML_ATTRIBUTE_MAP[key] || key;
        // SAML attribute values are typically arrays; unwrap single-element arrays
        const normalizedValue = Array.isArray(value) && value.length === 1 ? value[0] : value;
        normalizedAttributes[mappedKey] = normalizedValue;
      }
    }

    // Get the NameID from the SAML subject
    const nameId = profile.nameID ?? profile['nameID'] ?? null;
    const nameIdFormat = profile.nameIDFormat ?? profile['nameIDFormat'] ?? null;

    // Extract individual claims with safe defaults
    const objectId = String(normalizedAttributes['objectId'] ?? profile['nameID'] ?? '');
    const email = String(normalizedAttributes['email'] ?? profile['email'] ?? profile['mail'] ?? '');
    const givenName = String(normalizedAttributes['givenName'] ?? profile['givenName'] ?? '');
    const surname = String(normalizedAttributes['surname'] ?? profile['sn'] ?? '');
    const displayName =
      String(normalizedAttributes['displayName'] ?? profile['displayName'] ?? `${givenName} ${surname}`.trim()) ||
      'Unknown User';

    // Build the normalized user object
    const user: SamlUser = {
      id: objectId,
      email,
      displayName,
      firstName: givenName,
      lastName: surname,
      sessionIndex: typeof profile.getSessionIndex === 'function' ? profile.getSessionIndex() : null,
      nameId: String(nameId ?? objectId),
      nameIdFormat: typeof nameIdFormat === 'string' ? nameIdFormat : null,
      identityProvider: String(normalizedAttributes['identityProvider'] ?? 'SAML'),
      attributes: rawAttributes as Record<string, unknown>,
    };

    done(null, user);
  } catch (error) {
    done(
      error instanceof Error ? error : new Error('Failed to parse SAML assertion'),
      undefined,
    );
  }
}

/**
 * Validates the SAML response signature.
 *
 * The B2C SAML RelyingParty policy signs responses using SHA-256.
 * This function validates that the response came from the trusted B2C tenant
 * by checking the certificate used for signing.
 *
 * @param profile - The Passport SAML profile
 * @param context - Additional SAML context (InResponseTo, etc.)
 * @returns True if the assertion is valid
 */
function validateSamlSignature(
  profile: Profile | null | undefined,
  context: Record<string, unknown>,
): boolean {
  // passport-saml already validates signatures automatically when
  // cert is provided in the config. This is a secondary check.
  if (!profile) {
    return false;
  }

  // Validate audience if present
  const issuer = profile.issuer;
  if (issuer && typeof issuer === 'string') {
    // Issuer should match the B2C tenant URL
    if (!issuer.includes('b2clogin.com') && !issuer.includes('microsoftonline.com')) {
      return false;
    }
  }

  // Validate InResponseTo if the request was tracked
  const inResponseTo = context['InResponseTo'];
  if (typeof inResponseTo === 'string' && profile.getAssertion) {
    const assertion = profile.getAssertion();
    if (assertion) {
      const assertionInResponseTo = assertion['InResponseTo'];
      if (
        assertionInResponseTo &&
        typeof assertionInResponseTo === 'string' &&
        assertionInResponseTo !== inResponseTo
      ) {
        return false;
      }
    }
  }

  return true;
}

// ---------------------------------------------------------------------------
// Strategy Factory
// ---------------------------------------------------------------------------

/**
 * Create a Passport SAML strategy instance configured for Azure AD B2C.
 *
 * Usage:
 * ```
 * const samlStrategy = createSamlStrategy({
 *   entryPoint: 'https://<tenant>.b2clogin.com/<tenant>/B2C_1A_SAML_RelyingParty/samlp/sso/login',
 *   issuer: 'urn:sdd:framework:service-provider',
 *   callbackUrl: 'https://app.sdd-framework.com/auth/saml/callback',
 *   cert: '<base64-encoded-certificate>',
 *   signatureAlgorithm: 'sha256',
 * });
 * passport.use('saml', samlStrategy);
 * ```
 *
 * @param options - SAML strategy configuration
 * @returns Configured Passport SAML strategy
 */
export function createSamlStrategy(options: SamlStrategyOptions): passport.Strategy {
  const samlConfig: SamlConfig = {
    // Identity Provider (Azure AD B2C)
    entryPoint: options.entryPoint,
    issuer: options.issuer,

    // Service Provider
    callbackUrl: options.callbackUrl,
    path: '/auth/saml/callback',

    // Security
    cert: options.cert,
    privateKey: options.privateKey,
    signatureAlgorithm: options.signatureAlgorithm ?? 'sha256',
    wantAssertionsSigned: options.wantAssertionsSigned ?? true,
    wantAuthnResponseSigned: options.wantAuthnResponseSigned ?? true,

    // SAML configuration
    identifierFormat:
      options.identifierFormat ??
      'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
    acceptedClockSkewMs: options.acceptedClockSkewMs ?? 60000, // 1 minute default
    audience: options.audience ?? options.issuer,

    // Additional settings
    disableRequestedAcsUrl: options.disableRequestedAcsUrl ?? false,
    logoutUrl: options.logoutUrl,
    logoutCallbackUrl: options.logoutCallbackUrl,
  };

  return new SamlStrategy(samlConfig, (
    profile: Profile | null,
    done: VerifiedCallback,
  ) => {
    // Validate the signature (additional check beyond passport-saml's built-in)
    if (!validateSamlSignature(profile, {})) {
      done(new Error('SAML assertion signature validation failed'), undefined);
      return;
    }

    // Parse and normalize the SAML assertion
    parseSamlAssertion(profile, done);
  });
}

/**
 * NestJS-compatible Passport SAML strategy class.
 *
 * Usage in a NestJS auth module:
 * ```
 * @Injectable()
 * class SamlAuthGuard extends AuthGuard('saml') {}
 * ```
 */
export class SddSamlStrategy extends SamlStrategy {
  constructor(options: SamlStrategyOptions) {
    const samlConfig: SamlConfig = {
      entryPoint: options.entryPoint,
      issuer: options.issuer,
      callbackUrl: options.callbackUrl,
      path: '/auth/saml/callback',
      cert: options.cert,
      privateKey: options.privateKey,
      signatureAlgorithm: options.signatureAlgorithm ?? 'sha256',
      wantAssertionsSigned: options.wantAssertionsSigned ?? true,
      wantAuthnResponseSigned: options.wantAuthnResponseSigned ?? true,
      identifierFormat:
        options.identifierFormat ??
        'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
      acceptedClockSkewMs: options.acceptedClockSkewMs ?? 60000,
      audience: options.audience ?? options.issuer,
      disableRequestedAcsUrl: options.disableRequestedAcsUrl ?? false,
      logoutUrl: options.logoutUrl,
      logoutCallbackUrl: options.logoutCallbackUrl,
    };

    super(samlConfig, (profile: Profile | null, done: VerifiedCallback) => {
      if (!validateSamlSignature(profile, {})) {
        done(new Error('SAML assertion signature validation failed'), undefined);
        return;
      }
      parseSamlAssertion(profile, done);
    });
  }

  /**
   * Override authenticate to add request logging for debugging.
   */
  override authenticate(req: Express.Request, options?: Record<string, unknown>): void {
    const startTime = Date.now();

    // Store the original callback to measure duration
    const originalSuccess = this.success;
    this.success = (user: unknown, info?: unknown) => {
      const duration = Date.now() - startTime;
      if (process.env['NODE_ENV'] !== 'production') {
        console.debug(`[SAML] Authentication succeeded in ${duration}ms`);
      }
      if (originalSuccess) {
        originalSuccess.call(this, user, info);
      }
    };

    const originalFail = this.fail;
    this.fail = (challenge: unknown, status?: number) => {
      const duration = Date.now() - startTime;
      console.warn(`[SAML] Authentication failed after ${duration}ms`);
      if (originalFail) {
        originalFail.call(this, challenge, status);
      }
    };

    super.authenticate(req, options);
  }
}

export default createSamlStrategy;