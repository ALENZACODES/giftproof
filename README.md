# Giftproof: The Private Fitting Room

Three possibilities. Two yeses. One surprise.

Giftproof is a gift try-on flow built on the Clothsy try-on API. The buyer picks three items and writes a note for each. The recipient opens a private link, agrees to the try-on, and uploads one photo. The server makes three try-on previews at the same time. The recipient says yes or no to each one and picks a size. If at least two get a yes, the server secretly picks one of the approved items, and the recipient opens a gift box to see which one it is, along with the buyer's note.

The buyer never sees the recipient's photo, the previews, the sizes or the answers. The buyer only sees whether the gift is ready. The recipient link is claimed by the first browser that agrees to the try-on, and any other browser that opens it afterwards, including the buyer's, is told that the fitting room is already claimed.

## How it works

1. **Buyer.** On the storefront the buyer picks 3 of 6 items, all at the same price, and writes a note for each. The app creates a private link for the recipient and a separate status page for the buyer.
2. **Consent.** The recipient link does not show the items. The recipient confirms they are 18 or older and agrees to the photo being used for try-on previews. No photo is accepted before that. Agreeing also claims the fitting room for that browser with a private cookie, so the link cannot be opened by someone else later.
3. **Photo check.** Before any credit is spent, the server checks the photo: JPEG or PNG, at least 480 pixels on the short side, portrait orientation, not too dark or washed out, and not blurry. A photo that fails gets a plain explanation and can be replaced.
4. **Three try-ons in parallel.** The server uploads the photo once and the three garment images to Clothsy, starts three try-ons together, and polls each one every 2.5 seconds. Each try-on is timed on the server from the moment it starts until its result is ready. The photo is re-encoded to JPEG before upload, which drops camera metadata such as location.
5. **Verdicts.** For each preview the recipient picks "I would wear this", "Not for me" or "Preview looks off", and picks a size for each yes. A preview marked as off does not count as a yes.
6. **Two-yes rule.** With fewer than two yeses, nothing is sealed. The recipient can change their answers, or swap one item they did not say yes to for another item from the store. Each fitting room gets one swap, and only the new item is tried on. With two or more yeses, the server picks one approved item at random and seals it. Neither side sees which one until the reveal.
7. **Sealed order.** The buyer's status page then offers "Place sealed order". The recipient can open the gift only after that order is placed.
8. **Reveal.** The recipient opens the gift box and sees the chosen item, their size and the buyer's note. After that the buyer's status page shows which item it was.
9. **Report.** The fitting room report shows measured latency for each live try-on, failed and retried try-ons, previews flagged as off, and credits used, read from the Clothsy account before and after each live run. It charts live runs only, and it does not show any recipient's answers. A size chart with chest measurements is shown on the review screen to help with the size choice.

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
- A live run is refused if fewer than 3 credits plus the reserve set by LIVE_CREDIT_FLOOR are left. The default reserve is 3. The live site uses a reserve of 2, so with 8 credits left, two live runs of 3 credits each can go through and 2 credits stay in reserve.
- Each preview is labelled "Generated preview" on screen, with the note that the real fit may differ.
- A live gift can only be created with the live passcode, which the server reads from the `LIVE_PASSCODE` environment variable. If that variable is not set, live try-on is switched off and only the demo replay works. After 5 wrong passcodes from one address, that address is refused for 15 minutes. The address is the connection address, unless `TRUST_PROXY` is set to 1 because the server runs behind a proxy that sets `X-Forwarded-For`. This stops anyone who reaches the server from spending credits.
- Recipient photos and result images are deleted from the server after 24 hours.

## Demo replay

The free Clothsy plan has 20 credits, so the app has a demo replay mode. It replays three real Clothsy results saved from live runs with the sample photo, using the timings recorded in those runs, and uses no credits. Demo replay is labelled on the buyer and recipient screens. It only accepts the sample photo, because the saved results show that person.

Live mode calls Clothsy for real and uses 3 credits per full run.

## Measured results

From the live runs on December 24, 2026:

| Run | Try-on | Result | Latency |
| --- | --- | --- | --- |
| Live run 1 | Harbour Trench Coat | Success | 17.8 s |
| Live run 1 | Merino Crewneck | Success, preview off (brown band across the chest, not in the garment photo) | 25.9 s |
| Live run 1 | White T-shirt | Success after one automatic retry | 22.8 s |
| Live run 2 | Harbour Trench Coat | Success | 15.9 s |
| Live run 2 | Merino Crewneck | Success after one automatic retry, purple cuffs added | 19.0 s |
| Live run 2 | White T-shirt | Success | 29.5 s |
| Live run 3 | Harbour Trench Coat | Success | 18.8 s |
| Live run 3 | Red Cardigan | Success | 17.8 s |
| Live run 3 | White T-shirt | Success | 32.7 s |

- Each run started three try-ons in parallel. Live run 1 took 42.6 s in total, including 0.4 s for uploads. Live run 2 took 36.5 s in total, including 0.3 s for uploads. Live run 3 took 34.6 s in total, including 1.6 s for uploads.
- Median latency of the nine try-ons: 19.0 s. Range: 15.9 s to 32.7 s.
- Live runs 1 and 2 each had one try-on that was retried once. Live run 3 had no retry. Counting uploads and retries, all three previews were ready after 42.6 s, 36.5 s and 34.6 s, a median of 36.5 s. The latency of a retried try-on counts only its successful attempt.
- Before live run 2, the Merino Crewneck photo was cropped above a brown hem band at its bottom edge. The brown band did not appear again, but the preview added purple cuffs. The Merino Crewneck was then replaced by the Red Cardigan, which has a clean photo of the whole garment.
- In live run 3, all three previews matched their garments, and none was flagged as off.
- The saved demo results come from live run 3.
- Credits: 20 at the start, 12 used while building, 8 left.

## Photos and images

- Recipient sample photo: "Happy Smiling Man in Casual Attire Portrait" by Alfredo Dacosta on Pexels, photo id 41652096, [https://www.pexels.com/photo/happy-smiling-man-in-casual-attire-portrait-41652096/](https://www.pexels.com/photo/happy-smiling-man-in-casual-attire-portrait-41652096/). Used under the Pexels license ([https://www.pexels.com/license/](https://www.pexels.com/license/)), which allows free use.
- Garment images: free photos from Pexels, used under the Pexels license ([https://www.pexels.com/license/](https://www.pexels.com/license/)). Each one was cropped to a single front-facing garment with no people and placed on a light grey background by `scripts/prepare_garments.py`.

| Store item | Pexels photo | What the photo shows |
| --- | --- | --- |
| Harbour Trench Coat | [5424917](https://www.pexels.com/photo/5424917/) | Tan belted trench coat hanging on a hanger against a plain wall, cropped above the trousers below it |
| Red Cardigan | [36129313](https://www.pexels.com/photo/36129313/) | Red knit button cardigan hanging on a wooden hanger against a plain beige wall, whole garment from the front |
| White T-shirt | [18257675](https://www.pexels.com/photo/18257675/) | White t-shirt hanging on a hanger against a plain light wall |
| Sage Hoodie | [9594679](https://www.pexels.com/photo/9594679/) | Light sage green pullover hoodie |
| Navy Check Shirt | [28297697](https://www.pexels.com/photo/28297697/) | Navy and white checked button-up shirt, folded, seen from above on a plain grey background |
| Rose T-shirt | [9558761](https://www.pexels.com/photo/9558761/) | Dusty pink t-shirt hanging on a rack against a plain grey wall |

The saved demo results in `demo-cache/` come from the live run recorded on Dec 24 at 4:25 PM ET, with the Harbour Trench Coat, the Red Cardigan and the White T-shirt. All three previews match the current storefront photos. The earlier Merino Crewneck runs stay in `demo-cache/recorded-runs.json` under their original name, Merino Crewneck.
- Try-on results in `demo-cache/`: real Clothsy results for the sample photo.

## Run it

Needs Node.js 20 or newer and Python 3 with Pillow and NumPy for the photo check.

```
cp .env.example .env
# put the Clothsy key in .env as CLOTHSY_API_KEY=...
# set LIVE_PASSCODE in .env to allow live try-on
node --env-file=.env server/app.js
```

Open [http://localhost:3000](http://localhost:3000). Without a key the app still runs in demo replay. The mode is picked under "Demo settings" on the storefront, and a live try-on also needs the passcode.

### Docker

```
docker build -t giftproof .
docker run --rm -p 3000:3000 -e CLOTHSY_API_KEY=... -e LIVE_PASSCODE=... giftproof
```

The image has Node.js, Python 3, Pillow and NumPy. Leave out the key to run the demo replay only.

## Testing the live site

The live site is [https://giftproof.onrender.com](https://giftproof.onrender.com). It runs on a free Render service, which goes idle after 15 minutes without traffic. The first visit after that can take about a minute to load while the service starts again. Later pages load normally. Demo replay needs no passcode and uses no credits.

## Tests

```
npm test
```

The tests use a mock of the Clothsy API, so they never use credits. They cover the store rules, consent before any photo, the photo check, parallel live try-ons, the retry, the two-yes rule, the sealed order, the sealed pick, buyer privacy, the claimed recipient link, the live passcode, the one-item swap, demo replay and the credit reserve. Last run: 18 tests, 18 passed.

## Project layout

```
server/app.js          HTTP server, gift state, try-on runs, report
server/clothsy.js      Clothsy API client
server/products.js     The six store items and the size chart
Dockerfile             Container build with Node.js, Python, Pillow and NumPy
scripts/photo_check.py Photo quality check
scripts/prepare_garments.py  Crops the Pexels garment photos
scripts/render_garments.py  Draws the earlier flat garment images
scripts/run_flow.mjs   Drives one full gift through the API
public/                Storefront, buyer status, recipient fitting room, report
demo-cache/            Saved real try-on results and recorded run timings
test/                  Tests with a mocked Clothsy API
```

## Limits

- Gifts and runs made on the hosted site are kept only until the free Render service goes idle, because its local files are cleared when it spins down. The recorded runs stay, because they ship in `demo-cache/`. The credit meter on the report reads the current balance from the Clothsy account, so it stays right after that.
- The photo check looks at size, orientation, brightness and sharpness. It does not detect how many people are in the photo. Clothsy rejects photos that do not show exactly one adult, and a failed try-on is refunded.
- Gifts are kept in a local JSON file on the server.
- Sizes are picked by the recipient. The app does not predict a size.
- The fitting room is claimed by the first browser that agrees to the try-on. If the buyer opens the link and agrees first, the buyer claims the room, and the recipient then sees that it is already claimed.

## License

MIT. Copyright (c) 2026 John K.
