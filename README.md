# Yuletown

A small snowy town where Santa follows your cursor.

Move the pointer and he walks after it, around cars, elves and lamp posts. Scroll and a chimney rises under him, and he drops down it.

[yuletown.vercel.app](https://yuletown.vercel.app)

## Run locally

The page is static and loads Three.js from a CDN, so there is nothing to install.

```sh
python3 -m http.server
```

Then open http://localhost:8000.

## Files

- `index.html` holds Santa, the camera, lighting and post-processing.
- `city.js` builds the town from a fixed seed, so it is the same on every load.
