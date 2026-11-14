/** `kit-fonts` is a webpack alias for node_modules/@fontsource (see src/render/bundle.ts); woff2 files come back as URLs. */
declare module "kit-fonts/*" {
  const url: string;
  export default url;
}
