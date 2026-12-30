# Design System

This document records the shared design tokens used by the public website in `assets/css/styles.css`. The visual identity stays the same: cream, white, light blue, navy and gold.

## Spacing scale

Spacing uses an 8px foundation. A 4px step and a 12px step are the allowed 4px exceptions. Use the CSS custom properties; do not add one-off pixel values.

| Token | Value | Use |
| --- | --- | --- |
| `--space-1` | 4px | 4px exception: tight icon and inline gaps |
| `--space-2` | 8px | Base unit: small gaps, chips |
| `--space-3` | 12px | 4px exception: compact padding, skip link |
| `--space-4` | 16px | Default gap between related items |
| `--space-6` | 24px | Card padding, form groups |
| `--space-8` | 32px | Medium spacing |
| `--space-10` | 40px | Large gaps |
| `--space-12` | 48px | Section padding on small screens, page hero bottom |
| `--space-14` | 56px | Tight section padding, page hero top |
| `--space-16` | 64px | Footer padding, hero padding on small screens |
| `--space-20` | 80px | Standard section padding |
| `--space-24` | 96px | Hero top padding |
| `--space-26` | 104px | Hero bottom padding |

Em-based spacing inside text components (for example `0.55em` button padding) scales with the text size and is not part of this pixel scale.

## Typography scale

The base size is 16px. Text uses `rem`; headings use fluid `clamp()` values so they scale between phone and desktop.

| Token | Value | Use |
| --- | --- | --- |
| `--text-xs` | 0.75rem (12px) | Small labels, chips, meta |
| `--text-sm` | 0.875rem (14px) | Helper text, breadcrumbs, skip link |
| `--text-base` | 1rem (16px) | Body text |
| `--text-md` | 1.125rem (18px) | Lede paragraphs |
| `--text-lg` | 1.25rem (20px) | Card and person headings |
| `--text-xl` | 1.5rem (24px) | Large callouts |
| `--text-2xl` | 2rem (32px) | Large numbers and sub-headings |
| `--text-3xl` | 2.5rem (40px) | Section headings on wide screens |
| `--text-4xl` | 3rem (48px) | Page headings on wide screens |
| `--h1` | `clamp(2rem, 4.4vw, 3.4rem)` | Page H1 |
| `--h2` | `clamp(1.6rem, 3.2vw, 2.45rem)` | Section H2 |
| `--h3` | `clamp(1.2rem, 2vw, 1.55rem)` | Card and sub-section H3 |

Headings use `--font-head` (Playfair Display). Body text uses `--font-body` (Manrope). Existing component sizes that are not listed above stay as they are until a later phase; new work should use these tokens.

## Colour and contrast

The brand colours are unchanged. One darker gold is added for text and icons on light surfaces.

| Token | Value | Use |
| --- | --- | --- |
| `--gold` | `#B9962F` | Brand gold: fills, borders, decorative bars |
| `--gold-hover` | `#C7A43A` | Hover fill for gold buttons and back-to-top; keeps dark text at 6.04:1 |
| `--gold-ink` | `#7A5F16` | Gold text and icons on white, cream and light blue |
| `--gold-soft` | `#E8D9AE` | Soft gold accents on dark backgrounds |
| `--grey` | `#5F6D7B` | Secondary text on white, cream, powder blue and cream-2 (darkened from `#697786` so muted text passes AA on tinted backgrounds) |
| `--grey-2` | `#63717F` | Small meta text on white (darkened from `#8A97A5`) |

Contrast decisions:

- Gold buttons (`.btn-gold`, `.nav-cta a`, announcement bar, back-to-top hover) use dark navy text (`--deep-2`, `#122B45`) on `--gold`. White text on gold measured about 2.8:1, which fails WCAG AA. Dark navy on gold measures about 5.1:1.
- Gold button hover changes to `#C7A43A` so the dark text keeps at least 4.5:1 contrast.
- Eyebrow text, brand motto, person roles, testimonial stars and article link hover use `--gold-ink` instead of raw gold on light backgrounds.
- `--grey-2` was darkened so post meta and other small text on white reaches about 5:1. The old value was about 3:1.
- `--grey` was darkened in Phase 3 so muted text and breadcrumbs pass AA on cream, powder blue and cream-2 as well as white (4.72:1 to 5.30:1).
- Admin active sidebar items use `--deep2` on `--gold-bg` (5.12:1) instead of white on gold (2.81:1).
- Social icons on hover use a light gold fill with dark navy icons.
- Text on dark navy bands (top bar, hero, stat band, CTA band, footer) was checked and already meets AA. Footer bottom text is about 4.9:1.

## Focus visibility

All focusable elements use a 3px outline from `:focus-visible`. On light surfaces the outline is `--deep` (`#183653`, about 12:1 on white). Inside dark surfaces (hero, stat band, CTA band, footer, lightbox) the outline switches to `--focus-ring-on-dark` (`#F2E3AE`). The top bar staff portal link keeps its own visible focus outline.

## Skip link

Every public page and every admin shell page starts with:

```html
<a class="skip-link" href="#main-content">Skip to main content</a>
```

The main landmark on those pages has `id="main-content"`. The link is off-screen until it receives keyboard focus, then appears at the top left. It is visible on focus and has a high z-index so it sits above the header.

## Files

- `assets/css/styles.css`: tokens, focus styles, skip-link styles and contrast fixes.
- `admin/assets/admin.css`: admin skip-link style.
- `build_articles.py`: article template includes the skip link and main id.
