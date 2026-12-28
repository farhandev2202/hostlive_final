type BrandMarkProps = {
  tone?: 'on-dark' | 'on-light' | 'on-brand';
  compact?: boolean;
  subtitle?: string;
};

/** Hostlive brand mark using the official Hostlive logo. */
export function BrandMark({ tone = 'on-light', compact = false, subtitle }: BrandMarkProps) {
  const onDark = tone === 'on-dark';
  return (
    <span className="d-inline-flex align-items-center gap-2 min-w-0">
      <img
        src="/design-assets/assets/logo/hostlive-logo.svg"
        alt=""
        width={32}
        height={32}
        className="flex-shrink-0"
        style={{ height: 32, width: 'auto', objectFit: 'contain' }}
      />
      {compact ? null : (
        <span className="min-w-0">
          <span
            className="d-block text-truncate fw-bold"
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 19,
              lineHeight: 1.15,
              color: onDark ? '#fff' : 'var(--lk-heading-color)',
            }}
          >
            Hostlive
          </span>
          {subtitle ? (
            <span
              className="d-block text-truncate"
              style={{
                fontSize: 11,
                lineHeight: 1.2,
                fontWeight: 500,
                color: onDark ? 'var(--lk-nav-item-color)' : 'var(--lk-body-color)',
              }}
            >
              {subtitle}
            </span>
          ) : null}
        </span>
      )}
    </span>
  );
}
