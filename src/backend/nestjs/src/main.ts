/**
 * NestJS Application Bootstrap — SDD Framework Backend
 *
 * Configures:
 *  - Global API prefix
 *  - CORS with environment-based origin allowlist
 *  - Helmet for security headers
 *  - Session management (required for Passport-SAML)
 *  - Global validation pipe (class-validator integration)
 *  - Passport initialization and session serialization
 */

import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as session from 'express-session';
import * as passport from 'passport';
import helmet from 'helmet';

// Import your root application module
// import { AppModule } from './app.module';

// ------------------------------------------------------------------
// App bootstrap
// ------------------------------------------------------------------

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');

  // ----- Load environment-aware app module -----
  // In production, use a dynamic import of the AppModule
  // const { AppModule } = await import('./app.module');
  // const app = await NestFactory.create(AppModule, {
  //   logger: ['error', 'warn', 'log', 'debug', 'verbose'],
  // });

  // For the purpose of this standalone auth configuration, we show the
  // imperative setup pattern that any NestJS app using this auth code
  // should follow in its main.ts:

  // ----- Create the app (example using a minimal root module) -----
  const app = await NestFactory.create(
    // Create a minimal root module that imports AuthModule
    // This is a placeholder — the real app imports its own root module
    await import('./app.module').then((m) => m.AppModule),
    {
      // Buffer logs during startup
      bufferLogs: true,
      // Allow up to 100 request body size (adjust as needed)
      bodyParser: true,
    },
  );

  const configService = app.get(ConfigService);

  // ----- Global prefix -----
  const globalPrefix = configService.get<string>('API_PREFIX', 'api');
  app.setGlobalPrefix(globalPrefix);
  logger.log(`Global prefix set to: /${globalPrefix}`);

  // ----- CORS -----
  const allowedOrigins = getAllowedOrigins(configService, logger);
  app.enableCors({
    origin: allowedOrigins,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'Accept',
      'Origin',
      'X-Requested-With',
      'X-Correlation-ID',
    ],
    exposedHeaders: ['X-Correlation-ID', 'X-Request-Duration'],
    credentials: true,
    maxAge: 86400, // 24 hours preflight cache
  });
  logger.log(`CORS enabled for origins: ${allowedOrigins.join(', ')}`);

  // ----- Security (Helmet) -----
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", 'https://*.b2clogin.com'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          frameSrc: ["'self'", 'https://*.b2clogin.com'],
          connectSrc: ["'self'", 'https://*.b2clogin.com', 'https://*.azure.com'],
          imgSrc: ["'self'", 'data:'],
        },
      },
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );

  // ----- Session -----
  // SAML authentication requires a server-side session to persist the
  // authentication state across the redirect to/from B2C.
  const sessionSecret =
    configService.get<string>('SESSION_SECRET') ?? generateSessionSecret();
  const isProduction = configService.get<string>('NODE_ENV') === 'production';

  app.use(
    session({
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      name: 'sdd_sid',
      cookie: {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'lax',
        maxAge: 8 * 60 * 60 * 1000, // 8 hours
        path: '/',
      },
      store: undefined, // Use default MemoryStore; replace with Redis in production
    }),
  );
  logger.log('Session middleware configured');

  // ----- Passport -----
  app.use(passport.initialize());
  app.use(passport.session());

  // Serialize user into the session
  passport.serializeUser((user: any, done) => {
    // Store only the minimum needed to rehydrate the user
    done(null, {
      id: user.id ?? user.oid,
      email: user.email,
      roles: user.roles,
    });
  });

  // Deserialize user from the session
  passport.deserializeUser((sessionData: any, done) => {
    done(null, {
      id: sessionData.id,
      email: sessionData.email,
      roles: sessionData.roles ?? ['User'],
    });
  });

  // ----- Global validation pipe -----
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,         // Strip properties without decorators
      forbidNonWhitelisted: true, // Throw error on unknown properties
      transform: true,         // Auto-transform payloads to DTO types
      transformOptions: {
        enableImplicitConversion: true,
      },
      disableErrorMessages: isProduction, // Hide details in production
    }),
  );

  // ----- Start server -----
  const port = configService.get<number>('PORT', 3000);
  await app.listen(port, '0.0.0.0');

  // Flush buffered logs
  app.flushLogs();

  const appUrl = `http://localhost:${port}`;
  logger.log(`===========================================`);
  logger.log(`  SDD NestJS Backend started`);
  logger.log(`  Port:          ${port}`);
  logger.log(`  API prefix:    /${globalPrefix}`);
  logger.log(`  Environment:   ${process.env.NODE_ENV ?? 'development'}`);
  logger.log(`  URL:           ${appUrl}/${globalPrefix}`);
  logger.log(`===========================================`);
}

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

/**
 * Builds the CORS origin allowlist from configuration.
 * In production, this comes from the B2C-configured App Service settings.
 */
function getAllowedOrigins(
  configService: ConfigService,
  _logger: Logger,
): string[] | RegExp[] {
  const envOrigins = configService.get<string>('CORS_ALLOWED_ORIGINS');
  if (envOrigins) {
    return envOrigins.split(',').map((o) => o.trim()).filter(Boolean);
  }

  // Development defaults
  const nodeEnv = configService.get<string>('NODE_ENV', 'development');
  if (nodeEnv !== 'production') {
    return ['http://localhost:4200', 'http://localhost:3000'];
  }

  // Production: derive from the App Service URL
  const appName = configService.get<string>('WEBSITE_SITE_NAME');
  if (appName) {
    return [`https://${appName}.azurewebsites.net`];
  }

  return ['*']; // Fallback (not recommended for production)
}

/**
 * Generates a random session secret for development.
 * In production, this should come from Azure Key Vault.
 */
function generateSessionSecret(): string {
  const crypto = require('crypto') as typeof import('crypto');
  return crypto.randomBytes(48).toString('base64');
}

// ------------------------------------------------------------------
// Entry point — supports both direct execution and dynamic import
// ------------------------------------------------------------------

// If this file is executed directly (e.g., via `node dist/main.js`)
if (require.main === module) {
  bootstrap().catch((err) => {
    console.error('Bootstrap failed:', err);
    process.exit(1);
  });
}

export { bootstrap };