import {
  bulletinLinkFor,
  OFFICIAL_PAGES,
  type OfficialBulletinLink,
  type OfficialPage,
} from '@saagardrishti/shared';

import { uiText, type UiKey } from '@/lib/i18n';

const LINK =
  'inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ocean px-4 text-sm font-semibold text-ocean-dark hover:bg-ocean-soft';

const PAGE_LABEL = {
  portWarnings: 'officialPort',
  cyclones: 'officialCyclone',
  oceanState: 'officialOcean',
} as const satisfies Record<OfficialPage, UiKey>;

function PageLinks({ pages, locale }: { pages: readonly OfficialPage[]; locale: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {pages.map((page) => (
        <a
          key={page}
          href={OFFICIAL_PAGES[page]}
          target="_blank"
          rel="noopener noreferrer"
          className={LINK}
        >
          {uiText(locale)(PAGE_LABEL[page])} <span aria-hidden>↗</span>
        </a>
      ))}
    </div>
  );
}

/** Said once beside the links: the app cannot see how long a linked bulletin holds. */
const CheckTime = ({ locale }: { locale: string }) => (
  <p className="text-sm text-ink">{uiText(locale)('officialCheckTime')}</p>
);

/** Under an answer: the official pages for what it could not read. */
export function AnswerLinks({
  bulletin,
  pages = [],
  locale,
}: {
  bulletin?: OfficialBulletinLink | undefined;
  pages?: readonly OfficialPage[] | undefined;
  locale: string;
}) {
  if (!bulletin && pages.length === 0) return null;
  return (
    <div className="space-y-1.5">
      {pages.length > 0 ? <PageLinks pages={pages} locale={locale} /> : null}
      {bulletin ? <OfficialBulletinButton link={bulletin} locale={locale} /> : null}
      <CheckTime locale={locale} />
    </div>
  );
}

/** Opens IMD's own page for one stretch of coast, which it names: the app has not read it. */
function OfficialBulletinButton({ link, locale }: { link: OfficialBulletinLink; locale: string }) {
  const t = uiText(locale);
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <a href={link.url} target="_blank" rel="noopener noreferrer" className={LINK}>
        {t('officialView')} <span aria-hidden>↗</span>
      </a>
      <span className="text-xs text-muted">{['IMD', ...link.coasts].join(' · ')}</span>
    </div>
  );
}

/** The official pages for the coast looked at, in the Safety panel. */
export function OfficialLinks({ state, locale }: { state: string | null; locale: string }) {
  const t = uiText(locale);
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold text-ink">{t('officialTitle')}</h2>
      <p className="text-sm text-ink">{t('officialWhy')}</p>
      <OfficialBulletinButton link={bulletinLinkFor(state)} locale={locale} />
      <PageLinks pages={['portWarnings', 'cyclones', 'oceanState']} locale={locale} />
      <CheckTime locale={locale} />
    </section>
  );
}
