# LinkedIn Red Flags

> Not affiliated with, endorsed by or connected to LinkedIn. Use at your own risk.

A small Chrome extension for job seekers who are tired of fake job posts and scammers on LinkedIn ("$20/hour remote Flutter developer, apply via this link…").

Flag a post once. From then on, every post by the same person or company page, and every job post that links to the same job site, shows a red **🚩 Red flag** banner and is greyed out, so you can scroll past without checking profiles one by one.

## Other uses

A flag works on any post, not only job posts. It's just as handy for:

- "Recruiters" who ask for a training fee, an equipment deposit or your ID before any interview
- Fake recruiter profiles that copy a real company's name and logo
- Crypto, trading and "earn $500 a day from home" accounts
- Paid "referral" or "I'll get you hired at Google" sellers
- Engagement bait that keeps coming back with "Comment YES for the job list"

Flag them once, and every post they share after that, including reposts of the same link from new accounts, comes with a warning.

## How it works

- Every post in your LinkedIn feed gets a small round flag icon next to its `···` menu. It turns solid red once you've flagged that author.
- Pressing it saves, in this browser only:
  - the post's author: a person's profile id (`/in/…`) or a company page id (`/company/…`). It's the author of the post, not someone who only liked or commented on it;
  - the job links shared in the post. Short `lnkd.in` links are opened once to find the real site.
- Later posts by that author, and job posts linking to the same job site, get the red banner with the reason and are dimmed (hover to read them anyway). This includes posts that load while you scroll.
- Clicking the solid flag again, or **Remove flag** on the banner, undoes it.
- Links match by site, so flagging `apply.example.com` also marks posts linking to `career.example.com` or `example.com`.
- Sites everybody uses (Google Forms, bit.ly, Calendly, WhatsApp…) only match the exact same link, so one bad form doesn't flag everyone who uses Google Forms. On platforms that give everyone a subdomain (Notion, GitHub Pages, Workday…) only the same subdomain matches, and on job boards like Lever or Greenhouse only the same company page.

Click the toolbar icon to open the **reported list**: search it, **Remove** a single entry, **Clear all**, turn the buttons or the dimming off, and **Export** / **Import** the list as a JSON file (handy for a second computer or sharing a list with friends).

## Install (unpacked)

1. Download or clone this folder.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder (the one with `manifest.json`).
4. Refresh LinkedIn.

After pulling an update, click the reload icon on the extension card, then refresh LinkedIn.

## Privacy

The list lives in `chrome.storage.local` in your browser. Nothing is sent anywhere. The only network request the extension makes is opening an `lnkd.in` short link when you flag a post that contains one, to learn where it points. Permissions: `storage`; `linkedin.com` (to show the icons, and to restart them in open tabs after an update so you don't have to refresh); `lnkd.in` for that one request. It runs only on `linkedin.com`.

## Develop

```sh
npm i
CHROME=/path/to/chrome-for-testing npm test   # loads the extension and runs it on a sample feed
npm run zip                                   # linkedin-red-flags.zip for sharing
```

The test serves `tests/fixtures/feed.html` as `https://www.linkedin.com/feed/`, a copy of LinkedIn's 2026 feed markup (posts are `[componentkey^="update-card"]`, the author comes from the "Open control menu for post by …" button). If LinkedIn changes its layout, update `POST_SEL` and `authorOf()` in `src/content.js`, and the fixture.

## License

MIT. The software is provided as is, without warranty of any kind; see [LICENSE](LICENSE). Using it on LinkedIn is subject to LinkedIn's own User Agreement, which is between you and LinkedIn.
