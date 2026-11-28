# Project site

The static site for [simplehuman.cc](https://simplehuman.cc). It uses the
packages installed at the repository root.

```sh
npx astro dev --root site       # preview
npx astro build --root site     # build
cd site && npx cf deploy        # deploy (maintainers only)
```

Screenshots come from the app's demo workspace, never from real mail. To
update them, start the app with `npm run dev`, then run
`node site/scripts/capture.mjs` and convert the PNG files to WebP (see the
end of that script).
