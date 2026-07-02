/**
 * AuthModule — NestJS authentication module for SDD framework.
 *
 * Integrates Passport.js with strategies:
 *  - SAML 2.0 (vs Azure AD B2C custom policy)
 *  - Azure AD Bearer JWT (for API-to-API / SPA token validation)
 *
 * Configures from environment variables (per Terraform).
 */

import { Module, DynamicModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtModuleOptions } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { SamlStrategy } from 'passport-saml';

// ------------------------------------------------------------------
// Configuration interface
// ------------------------------------------------------------------

export interface SamlAuthConfig {
  /** B2C SAML metadata URL (custom policy endpoint) */
  metadataUrl: string;
  /** SP entity ID (e.g., application URL) */
  entityId: string;
  /** ACS callback URL served by this NestJS app */
  callbackUrl: string;
  /** Whether AuthnRequests must be signed */
  wantAuthnRequestsSigned: boolean;
  /** PEM-encoded decryption private key (SP cert for encrypted assertions, optional) */
  decryptionPvk?: string;
  /** PEM-encoded signing private key */
  privateKey?: string;
  /** B2C policy name */
  policyName: string;
  /** Issuer expected in the SAML assertion */
  issuer: string;
}

export interface AzureAdConfig {
  /** B2C tenant name */
  tenantName: string;
  /** B2C user flow / policy name for JWT validation */
  policyName: string;
  /** Application (client) ID of the API app registration */
  clientId: string;
  /** Audience to validate in the JWT */
  audience: string;
  /** B2C directory domain suffix (default .onmicrosoft.com) */
  authorityDomain?: string;
}

export interface AuthModuleOptions {
  saml?: SamlAuthConfig;
  azureAd?: AzureAdConfig;
  jwt?: Partial<JwtModuleOptions>;
  /** Whether to export the passport module (default: true) */
  exportPassport?: boolean;
}

// ------------------------------------------------------------------
// Module Definition
// ------------------------------------------------------------------

@Module({})
export class AuthModule {
  /**
   * Registers the AuthModule with the given configuration.
   * Both SAML and Azure AD are optional — register only what you need.
   */
  static register(options: AuthModuleOptions): DynamicModule {
    const imports: any[] = [];
    const providers: any[] = [];
    const exports: any[] = [];

    // Always import PassportModule
    imports.push(PassportModule.register({ defaultStrategy: 'jwt' }));

    // --- JWT Module (for signing and verifying JWTs) ---
    if (options.jwt || options.azureAd) {
      imports.push(
        JwtModule.registerAsync({
          imports: [ConfigModule],
          inject: [ConfigService],
          useFactory: (config: ConfigService): JwtModuleOptions => {
            return {
              secret:
                options.jwt?.secret ??
                config.get<string>('JWT_SECRET') ??
                'change-me-in-production',
              signOptions: {
                expiresIn:
                  options.jwt?.signOptions?.expiresIn ?? '1h',
                issuer:
                  options.jwt?.signOptions?.issuer ??
                  config.get<string>('JWT_ISSUER') ??
                  'sdd-auth-service',
                ...options.jwt?.signOptions,
              },
              ...options.jwt,
            };
          },
        }),
      );
      exports.push(JwtModule);
    }

    // --- SAML Strategy ---
    if (options.saml) {
      // We register the SAML strategy as a custom provider so we can inject it
      // into the AuthGuard
      providers.push({
        provide: 'SAML_STRATEGY_CONFIG',
        useValue: options.saml,
      });

      providers.push({
        provide: 'SAML_STRATEGY',
        useFactory: (config: SamlAuthConfig) => {
          return new SamlStrategy(
            {
              // Entity details
              callbackUrl: config.callbackUrl,
              entryPoint: '', // B2C will determine this from metadata
              issuer: config.entityId,

              // IdP metadata
              cert: [], // Loaded from metadata — not specified inline

              // Security
              wantAuthnRequestsSigned: config.wantAuthnRequestsSigned,
              signatureAlgorithm: 'sha256',
              digestAlgorithm: 'sha256',

              // Decryption
              decryptionPvk: config.decryptionPvk,

              // Additional SAML options
              identifierFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
              acceptedClockSkewMs: 300, // 5 minutes
              disableRequestedAuthnContext: false,
              authnContext: [
                'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport',
              ],

              // Custom
              additionalParams: {
                p: config.policyName,
              },
            },
            // Verify callback
            (profile: any, done: (err: any, user?: any, info?: any) => void) => {
              try {
                // Extract claims from the SAML profile
                const user = {
                  id: profile.nameID ?? profile['http://schemas.microsoft.com/identity/claims/objectidentifier'],
                  email: profile.email ?? profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'],
                  displayName: profile.displayName ?? profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name'],
                  givenName: profile.givenName ?? profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname'],
                  surname: profile.surname ?? profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname'],
                  roles: profile.roles ?? profile['extension_Roles'] ?? ['User'],
                  provider: 'saml-b2c',
                  claims: profile,
                };
                done(null, user);
              } catch (err) {
                done(err);
              }
            },
            // Logout callback
            (profile: any, done: (err: any, user?: any, info?: any) => void) => {
              done(null, { id: profile.nameID });
            },
          );
        },
        inject: ['SAML_STRATEGY_CONFIG'],
      });

      exports.push('SAML_STRATEGY');
    }

    // --- Azure AD Strategy ---
    if (options.azureAd) {
      providers.push({
        provide: 'AZURE_AD_CONFIG',
        useValue: options.azureAd,
      });

      // We export the config so the strategy file can use it
      exports.push('AZURE_AD_CONFIG');
    }

    // --- Register strategies from external files ---
    // The actual Passport strategy registration happens in the strategy classes
    // via @Injectable() and onModuleInit / constructor registration

    return {
      module: AuthModule,
      imports,
      providers,
      exports: [...exports, PassportModule],
    };
  }
}