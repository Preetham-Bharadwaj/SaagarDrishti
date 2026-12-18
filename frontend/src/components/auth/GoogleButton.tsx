'use client';

import Script from 'next/script';
import { useEffect, useRef, useState } from 'react';

/**
 * Google's own "Continue with Google" button (Google Identity Services).
 *
 * Google draws the button and runs the sign-in in its popup; this page only
 * receives an ID token, which it hands to the API. The API checks the token
 * against Google's keys before anyone is signed in: the browser's word about
 * who it is counts for nothing.
 */

interface GoogleIdentity {
  accounts: {
    id: {
      initialize: (options: {
        client_id: string;
        callback: (response: { credential?: string }) => void;
        ux_mode?: 'popup' | 'redirect';
        use_fedcm_for_prompt?: boolean;
      }) => void;
      renderButton: (element: HTMLElement, options: Record<string, unknown>) => void;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleIdentity;
  }
}

interface GoogleButtonProps {
  clientId: string;
  locale: string;
  onCredential: (credential: string) => void;
}

export function GoogleButton({ clientId, locale, onCredential }: GoogleButtonProps) {
  const holder = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    callback.current = onCredential;
  }, [onCredential]);

  // The script may already be on the page from an earlier visit to this screen.
  useEffect(() => {
    if (window.google) {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    const google = window.google;
    const element = holder.current;
    if (!loaded || !google || !element) {
      return;
    }
    google.accounts.id.initialize({
      client_id: clientId,
      callback: (response) => {
        if (response.credential) {
          callback.current(response.credential);
        }
      },
      ux_mode: 'popup',
    });
    element.replaceChildren();
    google.accounts.id.renderButton(element, {
      theme: 'filled_black',
      size: 'large',
      shape: 'pill',
      text: 'continue_with',
      width: Math.min(element.clientWidth || 320, 400),
      locale,
    });
  }, [loaded, clientId, locale]);

  return (
    <>
      <Script
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onLoad={() => setLoaded(true)}
      />
      <div ref={holder} className="flex min-h-11 w-full justify-center" />
    </>
  );
}
