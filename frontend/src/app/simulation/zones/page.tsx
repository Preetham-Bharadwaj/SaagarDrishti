import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { ZoneSimulationView } from '@/components/ZoneSimulationView';

export const metadata: Metadata = {
  title: 'Fishing zone simulation (not live data)',
  robots: { index: false, follow: false },
};

/** Choosing between fishing zones by other boats. Development only, as is its API. */
export default function ZoneSimulationPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <ZoneSimulationView />;
}
