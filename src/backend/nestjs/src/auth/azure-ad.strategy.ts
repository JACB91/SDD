/**
 * Azure AD Bearer Token Passport Strategy for NestJS.
 *
 * Validates JWTs issued by Azure AD B2C (v2 endpoint).
 * This is used when the Angular SPA sends its Bearer token
 * to the API — the token is validated against the B2C public keys.
 *
 * Dependencies: passport, passport-azure-ad, @nestjs/passport
 */

import {
  Injectable,
  Logger,
  OnModuleInit,
  Inject,
  Optional,
} from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { BearerStrategy } from 'passport-azure-ad';
import { ConfigService } from '@nestjs/config';

// ------------------------------------------------------------------
// Configuration interface
// ------------------------------------------------------------------

export interface AzureAdStrategyConfig {
  /** B2C tenant name, e.g. "contoso" */
  tenantName: string;
  /** B2C policy / user flow name, e.g. "B2C_1_signupsignin" */
  policyName: string;
  /** Application (client) ID of the API (the resource server) */
  clientId: string;
  /** Audience — typically the same as clientId for B2C API apps */
  audience?: string;
  /** Optional custom domain suffix (default: .onmicrosoft.com) */
  authorityDomain?: string;
}

// ------------------------------------------------------------------
// Strategy
// ------------------------------------------------------------------

@Injectable()
export class AzureAdStrategy
  extends PassportStrategy(BearerStrategy, 'azure-ad')
  implements OnModuleInit
{
  private readonly logger = new Logger(AzureAdStrategy.name);

  constructor(
    @Optional()
    @Inject('AZURE_AD_CONFIG')
    private readonly azureAdConfig?: AzureAdStrategyConfig,
    @Optional()
    private readonly configService?: ConfigService,
  ) {
    // Build configuration, prioritizing injected config over env vars
    const config = azureAdConfig ?? AzureAdStrategy.loadConfigFromEnv(configService);

    const metadataUrl = AzureAdStrategy.buildMetadataUrl(config);
    const audience = config.audience ?? config.clientId;
    const domain = config.authorityDomain ?? '.onmicrosoft.com';
    const authority = `https://${config.tenantName}.b2clogin.com/${config.tenantName}${domain}/${config.policyName}`;

    // Build the issuer URL (must match what B2C emits in the 'iss' claim)
    const issuer = `https://${config.tenantName}.b2clogin.com/${
      config.tenantName
    }${domain}/v2.0/`;

    super({
      identityMetadata: metadataUrl,
      clientID: config.clientId,
      audience: audience,
      issuer: issuer,
      policyName: config.policyName,
      isB2C: true,
      validateIssuer: true,
      loggingLevel: process.env.NODE_ENV === 'production' ? 'warn' : 'info',
      loggingNoPII: process.env.NODE_ENV === 'production',
      passReqToCallback: false,
      scope: ['openid', 'profile', 'offline_access'],
      // Clock skew tolerance (5 minutes)
      clockSkew: 300,
    });

    this.logger.log(
      `Azure AD Strategy initialised — tenant: ${config.tenantName}, ` +
        `policy: ${config.policyName}, audience: ${audience}`,
    );
  }

  onModuleInit(): void {
    this.logger.log('Azure AD Bearer strategy ready');
  }

  // ------------------------------------------------------------------
  // Passport verify callback
  // ------------------------------------------------------------------

  /**
   * Called by Passport after successfully validating the JWT.
   * The `tokenPayload` contains the decoded claims from the access token.
   *
   * We transform the B2C token claims into a normalized user object.
   */
  async validate(tokenPayload: any): Promise<ValidatedUser> {
    // Extract known B2C claims
    const user: ValidatedUser = {
      id: tokenPayload.oid ?? tokenPayload.sub, // Object ID is the immutable user ID
      email:
        tokenPayload.emails?.[0] ??
        tokenPayload.email ??
        tokenPayload.preferred_username,
      displayName: tokenPayload.name,
      givenName: tokenPayload.given_name,
      surname: tokenPayload.family_name,
      tenantId: tokenPayload.tid,
      policy: tokenPayload.tfp, // Trust Framework Policy (B2C)
      identityProvider: tokenPayload.idp, // e.g., "google.com" or "facebook.com"
      scopes: tokenPayload.scp?.split(' ') ?? [],
      roles: tokenPayload.extension_Roles?.split(',') ?? tokenPayload.roles ?? [],
      sessionId: tokenPayload.sid ?? null,
      // Keep raw payload for access to any custom claims
      rawClaims: tokenPayload,
    };

    // Assign default role if none present
    if (!user.roles || user.roles.length === 0) {
      user.roles = ['User'];
    }

    this.logger.debug(`Validated user: ${user.id} (${user.email})`);

    return user;
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------

  /**
   * Builds the OpenID Connect metadata URL for B2C.
   */
  private static buildMetadataUrl(config: AzureAdStrategyConfig): string {
    const domain = config.authorityDomain ?? '.onmicrosoft.com';
    const normalizedTenant = config.tenantName.endsWith(domain)
      ? config.tenantName
      : `${config.tenantName}${domain}`;

    return (
      `https://${config.tenantName}.b2clogin.com/` +
      `${normalizedTenant}/${config.policyName}/v2.0/.well-known/openid-configuration`
    );
  }

  /**
   * Fallback: loads configuration from environment variables.
   * Environment variable names match what Terraform provisions into
   * Azure App Service app settings.
   */
  private static loadConfigFromEnv(
    configService?: ConfigService,
  ): AzureAdStrategyConfig {
    const get = (key: string, fallback: string): string => {
      if (configService) {
        return configService.get<string>(key) ?? fallback;
      }
      return process.env[key] ?? fallback;
    };

    return {
      tenantName: get('AZURE_AD_B2C_TENANT_NAME', 'contoso'),
      policyName: get('AZURE_AD_B2C_POLICY_NAME', 'B2C_1_signupsignin'),
      clientId: get('AZURE_AD_B2C_API_CLIENT_ID', '00000000-0000-0000-0000-000000000000'),
      audience: get('AZURE_AD_B2C_API_AUDIENCE', ''),
      authorityDomain: get('AZURE_AD_B2C_AUTHORITY_DOMAIN', '.onmicrosoft.com'),
    };
  }
}

// ------------------------------------------------------------------
// Validated user interface
// ------------------------------------------------------------------

export interface ValidatedUser {
  id: string;
  email?: string;
  displayName?: string;
  givenName?: string;
  surname?: string;
  tenantId?: string;
  policy?: string;
  identityProvider?: string;
  scopes: string[];
  roles: string[];
  sessionId?: string | null;
  rawClaims: Record<string, any>;
}