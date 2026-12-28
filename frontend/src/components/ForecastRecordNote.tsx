'use client';

import type { ForecastRecord } from '@saagardrishti/shared';
import { useEffect, useState } from 'react';

import * as api from '@/lib/api';
import type { Translate } from '@/lib/i18n';

/** How often fishermen found the forecast right here. Nothing until enough have said so. */
export function ForecastRecordNote({ harbour, t }: { harbour: string; t: Translate }) {
  const [record, setRecord] = useState<ForecastRecord | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setRecord(null);
    api
      .forecastRecord(harbour, abort.signal)
      .then(setRecord)
      .catch(() => undefined);
    return () => abort.abort();
  }, [harbour]);
  if (!record?.counts) return null;
  const { calmer, same, rougher } = record.counts;
  return (
    <p className="rounded-xl bg-surface-2 p-3 text-sm text-ink" data-record>
      {t('recShown', {
        place: record.harbour,
        days: record.days,
        n: same,
        total: record.answers,
        r: rougher,
        c: calmer,
      })}{' '}
      {t('recWho')}
    </p>
  );
}
