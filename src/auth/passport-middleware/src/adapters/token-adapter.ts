/**
 * Token Adapter — Converts SAML assertions to JWT sessions for internal APIs.
 * Handles token caching, validation, and refresh token rotation.
 */
import * as jwt from 'jsonwebtoken';
import { createHash } from 'crypto';

export interface SamlClaims {
  objectId: string;
  email: string;
  displayName: string;
  identityProvider: string;
  sessionIndex: string;
}

export interface JwtPayload {
  sub: string;
  email: string;
  name: string;
  idp: string;
  sid: string;
  iat: number;
  exp: number;
  jti: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export class TokenAdapter {
  private readonly jwtSecret: string;
  private readonly accessTokenExpiry: number; // seconds
  private readonly refreshTokenExpiry: number;
  private readonly refreshTokens: Map<string, { userId: string; expiresAt: number }>;

  constructor(options: {
    jwtSecret: string;
    accessTokenExpiry?: number;
    refreshTokenExpiry?: number;
  }) {
    this.jwtSecret = options.jwtSecret;
    this.accessTokenExpiry = options.accessTokenExpiry ?? 3600; // 1 hour
    this.refreshTokenExpiry = options.refreshTokenExpiry ?? 604800; // 7 days
    this.refreshTokens = new Map();
  }

  /**
   * Convert SAML claims to a JWT access token + refresh token pair.
   */
  samlToJwt(claims: SamlClaims): TokenPair {
    const now = Math.floor(Date.now() / 1000);

    const payload: Omit<JwtPayload, 'iat' | 'exp' | 'jti'> = {
      sub: claims.objectId,
      email: claims.email,
      name: claims.displayName,
      idp: claims.identityProvider,
      sid: claims.sessionIndex,
    };

    const accessToken = jwt.sign(
      { ...payload, jti: this.generateJti() },
      this.jwtSecret,
      {
        algorithm: 'HS256',
        expiresIn: this.accessTokenExpiry,
        issuer: 'sdd-passport-middleware',
        audience: 'sdd-api',
        subject: claims.objectId,
      }
    );

    const refreshToken = this.generateRefreshToken(claims.objectId);

    return {
      accessToken,
      refreshToken,
      expiresIn: this.accessTokenExpiry,
    };
  }

  /**
   * Validate a JWT access token and return the decoded payload.
   * Throws if token is invalid, expired, or has wrong issuer/audience.
   */
  validateAccessToken(token: string): JwtPayload {
    try {
      const decoded = jwt.verify(token, this.jwtSecret, {
        algorithms: ['HS256'],
        issuer: 'sdd-passport-middleware',
        audience: 'sdd-api',
      });
      return decoded as JwtPayload;
    } catch (error: any) {
      if (error.name === 'TokenExpiredError') {
        throw new TokenExpiredError('Access token has expired');
      }
      if (error.name === 'JsonWebTokenError') {
        throw new TokenInvalidError(`Invalid access token: ${error.message}`);
      }
      throw error;
    }
  }

  /**
   * Validate a refresh token and return a new token pair.
   * Implements refresh token rotation: old token is invalidated.
   */
  refreshAccessToken(refreshToken: string): TokenPair {
    const stored = this.refreshTokens.get(refreshToken);
    if (!stored) {
      throw new TokenInvalidError('Refresh token not found');
    }
    if (Date.now() > stored.expiresAt) {
      this.refreshTokens.delete(refreshToken);
      throw new TokenExpiredError('Refresh token has expired');
    }

    // Invalidate old refresh token (rotation)
    this.refreshTokens.delete(refreshToken);

    // In production: fetch user claims from DB/cache using stored.userId
    const claims: SamlClaims = {
      objectId: stored.userId,
      email: '',
      displayName: '',
      identityProvider: '',
      sessionIndex: '',
    };

    return this.samlToJwt(claims);
  }

  /**
   * Check if a token will expire within the given threshold (seconds).
   */
  isExpiringSoon(token: string, thresholdSeconds: number = 300): boolean {
    try {
      const decoded = jwt.decode(token) as { exp?: number };
      if (!decoded?.exp) return true;
      const now = Math.floor(Date.now() / 1000);
      return decoded.exp - now < thresholdSeconds;
    } catch {
      return true;
    }
  }

  /**
   * Hash a SAML assertion ID for replay detection.
   */
  hashAssertionId(assertionId: string): string {
    return createHash('sha256').update(assertionId).digest('hex');
  }

  private generateRefreshToken(userId: string): string {
    const token = this.generateJti() + this.generateJti();
    this.refreshTokens.set(token, {
      userId,
      expiresAt: Date.now() + this.refreshTokenExpiry * 1000,
    });
    return token;
  }

  private generateJti(): string {
    return createHash('sha256')
      .update(`${Date.now()}-${Math.random()}`)
      .digest('hex')
      .substring(0, 16);
  }
}

export class TokenExpiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TokenExpiredError';
  }
}

export class TokenInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TokenInvalidError';
  }
}
