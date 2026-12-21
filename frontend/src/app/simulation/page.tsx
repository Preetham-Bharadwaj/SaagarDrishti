import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { SimulationView } from '@/components/SimulationView';

export const metadata: Metadata = {
  title: 'Geofencing simulation (not live data)',
  robots: { index: false, follow: false },
};

/**
 * The geofencing demonstration. For development only: the API does not have it
 * in production either, so there is nothing behind this page there.
 */
export default function SimulationPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <SimulationView />;
}
