// icons.tsx — the 16px inline SVG icon set, ported verbatim from the vanilla
// static/index.html markup (viewBox 0 0 24 24, stroke 1.6, currentColor) so the
// Primer re-skin keeps the app's existing glyphs. No emoji icons (spec §7).
//
// Sources (static/index.html L-ranges, in file order):
//   IconX, IconAlertCircle, IconCheckCircle, IconInfoCircle — L1592-1596
//     (FLASH_ICONS + flash-close/toast-close; note the vanilla paths use a
//     24-unit box at ~half stroke weight, kept as-is).
//   IconSearch — L1259        IconPlus   — L1266
//   IconSend, IconTrash, IconTable, IconSun, IconMoon — L1230-1244
//   IconDownload (L1233, filled) and IconUpload (L1236, filled) carry the
//   .fill class the vanilla applies (L291): fill=currentColor, no stroke.

import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function base(extra?: Partial<IconProps>) {
  return {
    viewBox: '0 0 24 24',
    'aria-hidden': true,
    ...extra,
  };
}

/** L1593 / L1619 — alert circle (flash error + close glyph). */
export function IconAlertCircle(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base()} {...rest}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4m0 4h.01" />
    </svg>
  );
}

/** L1594 — check circle (success toast/flash). */
export function IconCheckCircle(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base()} {...rest}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5" />
    </svg>
  );
}

/** L1595 — info circle (attention flash + its close glyph). */
export function IconInfoCircle(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base()} {...rest}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5m0-8h.01" />
    </svg>
  );
}

/** L1593 / L1619 — x (close glyph, 14px in the flash/toast close buttons). */
export function IconX(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base()} {...rest}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

/** L1259 — search (toolbar search box). */
export function IconSearch(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base()} {...rest}>
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.35-4.35" />
    </svg>
  );
}

/** L1266 — plus (New DB button). */
export function IconPlus(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base()} {...rest}>
      <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
    </svg>
  );
}

/** L1230 / L1304 — send (tester toggle + empty-state CTA). */
export function IconSend(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base()} {...rest}>
      <path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z" />
    </svg>
  );
}

/** L1280 — trash (clear-displayed-logs button). */
export function IconTrash(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base()} {...rest}>
      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
    </svg>
  );
}

/** L1240 — table (export CSV icon). */
export function IconTable(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base()} {...rest}>
      <path d="M4 4h16v16H4zM4 9h16M4 14h16M9 4v16" />
    </svg>
  );
}

/** L1243 — sun (theme toggle, light half). */
export function IconSun(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base()} {...rest}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

/** L1244 — moon (theme toggle, dark half). */
export function IconMoon(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base()} {...rest}>
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
  );
}

/** L1233 — download (export JSON, filled per vanilla L291). */
export function IconDownload(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base({ fill: 'currentColor', stroke: 'none' })} {...rest}>
      <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" />
    </svg>
  );
}

/** L1236 — upload (import, filled per vanilla L291). */
export function IconUpload(props: IconProps) {
  const { className, ...rest } = props;
  return (
    <svg className={className} {...base({ fill: 'currentColor', stroke: 'none' })} {...rest}>
      <path d="M9 16h6v-6h4l-7-7-7 7h4zM5 18h14v2H5z" />
    </svg>
  );
}
