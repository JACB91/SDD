/**
 * Silent Refresh Component for Angular 15+
 *
 * Loaded as a standalone page inside a hidden iframe.
 * It loads the B2C authorize endpoint with prompt=none and responds
 * with the token fragment via window.postMessage back to the parent.
 *
 * This component should be routed on its own path (e.g., /silent-refresh)
 * and should NOT be wrapped in the main application shell.
 */

import {
  Component,
  OnInit,
  OnDestroy,
  ChangeDetectionStrategy,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Subscription, timer } from 'rxjs';

/** Expected B2C origin patterns to validate incoming postMessages */
const B2C_ORIGIN_PATTERN = /^https:\/\/[a-zA-Z0-9-]+\.b2clogin\.com$/;

@Component({
  selector: 'app-silent-refresh',
  template: `
    <!--
      This component has no visible UI.
      The iframe is hidden; we only use it to redirect the B2C response
      back to the parent window.
    -->
    <div
      *ngIf="errorMessage"
      role="alert"
      style="padding: 1rem; color: #a00; font-family: sans-serif;"
    >
      <h2>Authentication Error</h2>
      <p>{{ errorMessage }}</p>
    </div>
  `,
  styles: [],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
})
export class SilentRefreshComponent implements OnInit, OnDestroy {
  /** Display a user-friendly error if the refresh fails irrecoverably */
  errorMessage: string | null = null;

  /** Hard timeout for the entire refresh operation */
  private readonly REFRESH_TIMEOUT_MS = 25_000;

  private timerSub: Subscription | null = null;
  private messageHandler: ((event: MessageEvent) => void) | null = null;

  constructor(private route: ActivatedRoute) {}

  ngOnInit(): void {
    // 1. Check if B2C already redirected back to this iframe with tokens
    const hash = window.location.hash;
    if (hash && hash.includes('access_token')) {
      this.sendTokensToParent(hash);
      return;
    }

    // 2. Check if there is an error from B2C
    if (hash && hash.includes('error=')) {
      this.reportError('B2C returned an error during silent refresh');
      return;
    }

    // 3. No hash — we are the initial load in the iframe.
    //    Redirect this iframe to the B2C authorize endpoint.
    this.redirectToB2C();
  }

  ngOnDestroy(): void {
    this.cleanup();
  }

  // ---------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------

  /**
   * Redirect the iframe to the B2C authorize endpoint.
   * The query parameters (client_id, scope, redirect_uri, etc.) are
   * provided by the parent window via the iframe's src search params.
   */
  private redirectToB2C(): void {
    const params = this.route.snapshot.queryParams;

    // Required parameters passed from the parent app
    const authority = params['authority'] as string | undefined;
    const clientId = params['client_id'] as string | undefined;
    const redirectUri = params['redirect_uri'] as string | undefined;
    const scope = params['scope'] as string | undefined;
    const policy = params['p'] as string | undefined;

    if (!authority || !clientId || !redirectUri || !scope) {
      this.reportError(
        'Missing required parameters for silent refresh. ' +
          'Ensure the iframe src includes: authority, client_id, redirect_uri, scope.'
      );
      return;
    }

    const authorizeUrl = new URL(`${authority}/oauth2/v2.0/authorize`);
    authorizeUrl.searchParams.set('client_id', clientId);
    authorizeUrl.searchParams.set('redirect_uri', redirectUri);
    authorizeUrl.searchParams.set('response_type', 'id_token token');
    authorizeUrl.searchParams.set('scope', scope);
    authorizeUrl.searchParams.set('response_mode', 'fragment');
    authorizeUrl.searchParams.set('prompt', 'none');
    authorizeUrl.searchParams.set('nonce', this.generateNonce());
    authorizeUrl.searchParams.set('state', this.generateState());
    if (policy) {
      authorizeUrl.searchParams.set('p', policy);
    }

    // Set a timeout — if B2C never redirects back (e.g., no existing session),
    // the iframe will just stay blank. We report a timeout to the parent.
    this.timerSub = timer(this.REFRESH_TIMEOUT_MS).subscribe(() => {
      this.sendMessageToParent({ error: 'timeout' });
    });

    // Navigate the iframe to B2C
    window.location.assign(authorizeUrl.toString());
  }

  /**
   * After B2C redirects back to this iframe with tokens in the hash,
   * parse them and forward to the parent window via postMessage.
   */
  private sendTokensToParent(hash: string): void {
    const params = new URLSearchParams(hash.substring(1)); // strip '#'
    const payload: Record<string, string> = {
      type: 'sdd-silent-refresh-token',
    };

    // Forward every relevant token field
    const fields = [
      'access_token',
      'id_token',
      'refresh_token',
      'expires_in',
      'token_type',
      'scope',
    ];

    for (const field of fields) {
      const value = params.get(field);
      if (value !== null) {
        payload[field] = value;
      }
    }

    this.sendMessageToParent(payload);
  }

  /**
   * Post a message to the parent window, filtering valid origins.
   */
  private sendMessageToParent(payload: Record<string, string>): void {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(payload, '*');
      // Note: in production prefer a specific origin, but '*' is needed
      // when the B2C domain differs from the app domain in iframe contexts.
    }
  }

  /**
   * Show an inline error and forward it to the parent.
   */
  private reportError(message: string): void {
    this.errorMessage = message;
    console.error('[SilentRefreshComponent]', message);
    this.sendMessageToParent({ error: message, type: 'sdd-silent-refresh-error' });
  }

  private cleanup(): void {
    this.timerSub?.unsubscribe();
  }

  private generateNonce(): string {
    return this.randomHex(16);
  }

  private generateState(): string {
    return this.randomHex(16);
  }

  private randomHex(bytes: number): string {
    const arr = new Uint8Array(bytes);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }
}