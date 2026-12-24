# Giftproof: The Private Fitting Room

Three possibilities. Two yeses. One surprise.

Giftproof is a gift try-on flow built on the Clothsy try-on API. The buyer picks three items and writes a note for each. The recipient opens a private link, agrees to the try-on, and uploads one photo. The server makes three try-on previews at the same time. The recipient says yes or no to each one and picks a size. If at least two get a yes, the server secretly picks one of the approved items, and the recipient opens a gift box to see which one it is, along with the buyer's note.

The buyer never sees the recipient's photo, the previews, the sizes or the answers. The buyer only sees whether the gift is ready.

## How it works

1. **Buyer.** On the storefront the buyer picks 3 of 6 items, all at the same price, and writes a note for each. The app creates a private link for the recipient and a separate status page for the buyer.
2. **Consent.** The recipient link does not show the items. The recipient confirms they are 18 or older and agrees to the photo being used for try-on previews. No photo is accepted before that.
3. **Photo check.** Before any credit is spent, the server checks the photo: JPEG or PNG, at least 480 pixels on the short side, portrait orientation, not too dark or washed out, and not blurry. A photo that fails gets a plain explanation and can be replaced.
4. **Three try-ons in parallel.** The server uploads the photo once and the three garment images to Clothsy, starts three try-ons together, and polls each one every 2.5 seconds. Each try-on is timed on the server from the moment it starts until its result is ready. The photo is re-encoded to JPEG before upload, which drops camera metadata such as location.
5. **Verdicts.** For each preview the recipient picks "I would wear this", "Not for me" or "Preview looks off", and picks a size for each yes. A preview marked as off does not count as a yes.
6. **Two-yes rule.** With fewer than two yeses, nothing is sealed and the recipient can change their answers. With two or more, the server picks one approved item at random and seals it. Neither side sees which one until the reveal.
7. **Reveal.** The recipient opens the gift box and sees the chosen item, their size and the buyer's note. After that the buyer's status page shows which item it was.
8. **Report.** The fitting room report shows measured latency for each try-on, failed and retried try-ons, previews flagged as off, and credits used, read from the Clothsy account before and after each live run.

## Clothsy API use

All Clothsy calls are made by the Node server. The API key is read from the environment and is never sent to the browser.

| Endpoint | Use in Giftproof |
| --- | --- |
| `GET /account` | Checks the credit balance before a run and measures credits used after it. |
| `POST /images` | Uploads the recipient photo once and each of the three garment images. |
| `POST /tryons` | Starts each try-on with the uploaded ids, the product title and `consent: true`. Each try-on has its own idempotency key. |
| `GET /tryons/{id}` | Polled until the try-on succeeds or fails. |

Other handling:

- Result images are downloaded by the server and served only to the holder of the recipient link. Clothsy result links are never passed to the browser.
- If a try-on fails to start or ends as failed, the server retries it once. There is at most one automatic retry per run, so one run uses at most 4 credits.
- A live run is refused if fewer than 6 credits are left, which keeps a reserve for later runs.
- Each preview is labelled "Generated preview" on screen, with the note that the real fit may differ.
- Recipient photos and result images are deleted from the server after 24 hours.

## Demo replay

The free Clothsy plan has 20 credits, so the app has a demo replay mode. It replays three real Clothsy results saved from live runs with the sample photo, using the timings recorded in those runs, and uses no credits. Demo replay is labelled in the buyer, recipient and report screens. It only accepts the sample photo, because the saved results show that person.

Live mode calls Clothsy for real and uses 3 credits per full run.

## Measured results

From the live runs on December 24, 2026:

| Try-on | Result | Latency |
| --- | --- | --- |
| Harbour Wool Coat | Success | 18.1 s |
| Linen Overshirt | Success | 17.5 s |
| Merino Crewneck | Could not be started, no credit used | none |
| Merino Crewneck (single retry) | Success | 20.8 s |

- The coat and overshirt ran in parallel in one live run. That run took 18.9 s in total, including 0.5 s for uploads.
- Median latency of the three successful try-ons: 18.1 s. Slowest: 20.8 s.
- The merino crewneck latency comes from a single retry, not from the parallel run.
- Credits: 20 at the start, 3 used while building, 17 left.

## Photos and images

- Recipient sample photo: "Happy Smiling Man in Casual Attire Portrait" by Alfredo Dacosta on Pexels, photo id 41652096, [https://www.pexels.com/photo/happy-smiling-man-in-casual-attire-portrait-41652096/](https://www.pexels.com/photo/happy-smiling-man-in-casual-attire-portrait-41652096/). Used under the Pexels license ([https://www.pexels.com/license/](https://www.pexels.com/license/)), which allows free use.
- Garment images: flat renders drawn for this project by `scripts/render_garments.py`.
- Try-on results in `demo-cache/`: real Clothsy results for the sample photo.

## Run it

Needs Node.js 20 or newer and Python 3 with Pillow and NumPy for the photo check.

```
cp .env.example .env
# put the Clothsy key in .env as CLOTHSY_API_KEY=...
node --env-file=.env server/app.js
```

Open [http://localhost:3000](http://localhost:3000). Without a key the app still runs in demo replay.

## Tests

```
npm test
```

The tests use a mock of the Clothsy API, so they never use credits. They cover the store rules, consent before any photo, the photo check, parallel live try-ons, the retry, the two-yes rule, the sealed pick, buyer privacy, demo replay and the credit reserve. Last run: 10 tests, 10 passed.

## Project layout

```
server/app.js          HTTP server, gift state, try-on runs, report
server/clothsy.js      Clothsy API client
server/products.js     The six store items
scripts/photo_check.py Photo quality check
scripts/render_garments.py  Draws the garment images
scripts/run_flow.mjs   Drives one full gift through the API
public/                Storefront, buyer status, recipient fitting room, report
demo-cache/            Saved real try-on results and recorded run timings
test/                  Tests with a mocked Clothsy API
```

## Limits

- The photo check looks at size, orientation, brightness and sharpness. It does not detect how many people are in the photo. Clothsy rejects photos that do not show exactly one adult, and a failed try-on is refunded.
- Gifts are kept in a local JSON file on the server.
- Sizes are picked by the recipient. The app does not predict a size.

## License

MIT. Copyright (c) 2026 John K.
