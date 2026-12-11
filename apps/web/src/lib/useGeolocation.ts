'use client';

import type { GeoPoint } from '@saagardrishti/shared';
import { useCallback, useState } from 'react';

export type GeolocationStatus = 'idle' | 'locating' | 'granted' | 'error';

interface GeolocationState {
  position: GeoPoint | null;
  accuracyMetres: number | null;
  status: GeolocationStatus;
  error: string | null;
}

const INITIAL_STATE: GeolocationState = {
  position: null,
  accuracyMetres: null,
  status: 'idle',
  error: null,
};

function describeError(error: GeolocationPositionError): string {
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return 'Location permission was denied. Enable it in your browser settings to get position-aware answers.';
    case error.POSITION_UNAVAILABLE:
      return 'Your position is not available right now. Try again once you have a clearer sky view.';
    case error.TIMEOUT:
      return 'Timed out while finding your position. Please try again.';
    default:
      return 'Could not determine your position.';
  }
}

/** Thin wrapper over the browser Geolocation API with friendly error copy. */
export function useGeolocation() {
  const [state, setState] = useState<GeolocationState>(INITIAL_STATE);

  const requestPosition = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setState({
        position: null,
        accuracyMetres: null,
        status: 'error',
        error: 'This browser does not support geolocation.',
      });
      return;
    }

    setState((previous) => ({ ...previous, status: 'locating', error: null }));

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setState({
          position: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          },
          accuracyMetres: Math.round(position.coords.accuracy),
          status: 'granted',
          error: null,
        });
      },
      (error) => {
        setState({
          position: null,
          accuracyMetres: null,
          status: 'error',
          error: describeError(error),
        });
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  }, []);

  const clearPosition = useCallback(() => setState(INITIAL_STATE), []);

  return { ...state, requestPosition, clearPosition };
}
