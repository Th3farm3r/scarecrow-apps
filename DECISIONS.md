# Decisions

Questions the specification, "Scarecrow apps handoff" revision 2, leaves open,
with the default taken. The node's own questions are in its repository.

## Open questions

### Q1. The node's crates have no release tag yet (A0, 2026-12-15)

`sc-primitives`, `sc-crypto` and `sc-wallet` are to come from the node's
repository, pinned to a release tag. The first tag is made on launch day.
Nothing needs the crates at A0. Default: if a milestone needs them before the
launch, they are pinned to a full commit ID of the node's `main`, and moved to
the tag once there is one. `cargo deny` allows that repository and no other.

### Q2. Some colours miss the contrast that WCAG AA asks (A0, 2026-12-15)

The tokens are to have exact values, and the contrast is to meet WCAG AA in
both themes. Text needs 4.5 to 1, and the edge of an input 3 to 1. Measured,
these fall short:

| Pair                           | Contrast | Needed            |
| ------------------------------ | -------- | ----------------- |
| Light: `good` on `bg`          | 4.34     | 4.5 as text       |
| Light: `field-line` on `bg`    | 2.56     | 3                 |
| Light: `field-line` on `panel` | 2.83     | 3                 |
| Dark: `field-line` on `panel`  | 2.74     | 3                 |
| Light: `straw` on `bg`         | 1.66     | 3 as a focus ring |

Default: the values are unchanged. `good` is used on cards and fields only,
where it passes. The focus ring is drawn twice, in straw and in ink (Q3).
Input borders need a ruling before A5: `#6b7972` in dark and `#7d8984` in
light would pass on every ground.

### Q3. The focus ring (A0, 2026-12-15)

The mockup draws it in straw. On the light theme it is close to invisible.
Default: a straw ring with an ink ring inside it, in both themes. The larger
contrast of the two is above 3 to 1 on every ground, and a test checks it.

### Q4. Tokens the table leaves out (A0, 2026-12-15)

The mockup uses a few colours that the table does not name. Default: `nav-ink`
and `nav-active-ink`, the text on the sidebar and on its current item, are
taken from the mockup, and `on-straw` and `chart-area` from the table's notes.

### Q5. URLs that are in a bundle but never requested (A0, 2026-12-15)

The test on built bundles is to fail on any URL to a third party. React and
Next.js put some in every bundle: names of XML namespaces, help links inside
error messages, and one copyright note. Default: `ci/third-parties.mjs` lists
those, each with its reason, and fails on everything else. A listed URL still
fails where a page would load it, such as in a `src`.

### Q6. The website's folder (A0, 2026-12-15)

The table says `site/` is already here, but the repository did not exist.
Default: the website's current files are copied in, without the script that
deploys them, which is about the Farmer's server. The website keeps its own
fonts and colours: "one source" is asked of the two apps.

### Q7. TypeScript 6, not 7 (A0, 2026-12-15)

TypeScript 7 is the newest, and it is a rewrite. Default: 6.0.3, the last of
the line before it, as the careful choice beside Next.js, which checks types
when it builds. Version 7 has not been tried.
