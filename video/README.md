# The Shiplet film

The 30-second, silent, looping film on the public page (`control-plane/public/shiplet-intro.mp4`), made with
[Remotion](https://www.remotion.dev). Seven scenes, one idea each: the PR → preview loop, one app and database per pull
request, your own server (outbound only), no secrets (GitHub's identity), cleaned preview data, failures going back to
the agent, and the end card.

```bash
cd video && npm install
npm run studio          # edit live in the browser
npm run stills          # check the busiest frame of each scene before a full render (out/still-*.png)
npm run render          # out/shiplet.mp4 (1920×1080, ~31 s) and out/poster.jpg
cp out/shiplet.mp4 ../control-plane/public/shiplet-intro.mp4 && cp out/poster.jpg ../control-plane/public/shiplet-intro.jpg
```

## Changing the words without touching the scenes

Every word a viewer reads is a prop with a default (`defaultProps` in `src/Video.tsx`, checked by a zod schema).
Input props override them for one render ([passing props](https://www.remotion.dev/docs/passing-props)):

```bash
echo '{"url": "shiplet.example.com", "tagline": "Every pull request, running."}' > props.json
npm run fonts && node render.mjs video out/shiplet.mp4 props.json
```

Props you leave out keep their defaults. `scenes.<name>` is `[small label, headline]` for each scene.

Without Chrome Headless Shell installed, set `CHROME=/path/to/chrome`.

## License

Remotion is free for individuals and for teams of up to 3 people, commercial use included. A bigger team needs a
Remotion Company License to keep rendering it: https://www.remotion.dev/docs/license
