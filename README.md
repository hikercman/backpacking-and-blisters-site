# Backpacking & Blisters website

Rebuilds itself every Monday at noon, Mountain Time, from the podcast feed and the YouTube channel. No monthly fee.

## Put it online (once)

1. Make a free account at github.com and install GitHub Desktop (desktop.github.com). Sign in.
2. Unzip this folder. In GitHub Desktop choose **File > Add local repository**, pick the folder, and accept the offer to **create a repository** there.
3. Press **Publish repository** and **untick "Keep this code private"**. It must be public to be free.
4. On github.com open the repository, then **Settings > Pages**, and set **Source** to **GitHub Actions**.
5. Open the **Actions** tab, choose **Monday update**, and press **Run workflow**. The first run also makes a few transcripts, so give it up to two hours. When it goes green, the finished job shows the site's temporary address.
6. In **Actions**, choose **Transcribe the back catalog** and press **Run workflow** once. After that it runs by itself, five nights a week, until every episode is done.

## Move your domain over

1. In **Settings > Pages**, type `backpackingandblisters.com` under **Custom domain** and save.
2. Straight away, run **Monday update** and wait for the green check. This rebuilds the site for its new address, so nothing is broken when the switch happens.
3. At GoDaddy, open the domain's **DNS** page. Remove the `A` record for `@` that points at the old website, and add four `A` records for `@`: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`. Change the `www` CNAME to `hikercman.github.io`. Leave the `NS` records alone.
4. When it becomes available, tick **Enforce HTTPS** in Settings > Pages (up to a day).
5. Once the new site loads at your address, cancel the GoDaddy *website* plan. Keep the *domain*.

## Tell Google about it (after the domain is moved)

At search.google.com/search-console, add `backpackingandblisters.com`, then under **Sitemaps** submit `sitemap.xml`. It lists every episode page.

## What happens each Monday

It starts at noon Mountain Time (GitHub can start late) and finishes within the hour or so. It reads the feed, makes a page for each new episode, attaches the video with the matching title, transcribes the audio, updates search and publishes. If the feed is broken or half empty it stops, and last week's site stays up.

## Changing things

Edit files on github.com with the pencil button, then run **Monday update** or wait for Monday.

| To change | Edit |
|---|---|
| Links, host bios, topics, short cut or full video | `site.config.json` (`preferredVideo` is `clip` or `full`) |
| A wrong or missing video | `data/video-overrides.json`: add `"490": "VIDEO_ID"` under `clip` or `full` |
| A misheard word in transcripts | `transcriptFixes` in `site.config.json` fixes it on every page |
| Logo | replace `assets/logo.png` with a white logo on a transparent background |
| Gear We Use page | the "Our Favorite Gear" list in your show notes; the newest episode's list is used. To swap an item on the site only, add it to `gearSwaps` in `site.config.json`. To change a picture, edit `image` for that link in `data/gear-photos.json` |
| Photos | replace a file in `assets/photos` with a new one of the same name: `carl.jpg`, `jesse.jpg`, `group.jpg`, or the two `welcome` sizes |
| Welcome text and the "Start with these" episodes | `welcome` and `startHere` in `site.config.json` |
| Colors and layout | `assets/site.css` |

Each run's summary page lists episodes with no matching video. GitHub emails you if a run fails.
