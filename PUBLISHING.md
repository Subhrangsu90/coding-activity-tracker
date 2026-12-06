# Publishing to the VS Code Marketplace

## One-time setup

1. **Push the code to GitHub.** Create a public repository and push this folder to it.
2. **Fill in the placeholders.** In `package.json`, replace `YOUR-GITHUB-USER` in `repository`, `bugs` and `homepage` with your GitHub user or organization.
3. **Create a publisher.** Sign in at <https://marketplace.visualstudio.com/manage> with a Microsoft account and create a publisher. Put its ID in `package.json` as `"publisher"`, replacing `YOUR-PUBLISHER-ID`.
4. **Create a Personal Access Token.** At <https://dev.azure.com>, open *User settings → Personal access tokens → New token*. Set *Organization* to **All accessible organizations** and *Scopes* to **Custom defined → Marketplace → Manage**. Copy the token.
5. **Log in:** run `npx vsce login <publisher-id>` and paste the token.
6. **Install the tools:** run `npm install`.

## Each release

1. Bump `version` in `package.json` (for example `0.1.1`, or `npx vsce publish patch` does it for you).
2. Add a `## [x.y.z] - date` section to `CHANGELOG.md`.
3. Test the build: run `npm run package`, then install the `.vsix` with `code --install-extension coding-activity-tracker-x.y.z.vsix` and try it.
4. Publish: run `npm run release`. This checks that no placeholders are left and that the changelog has the version, runs the tests, then uploads.

The listing appears within a few minutes at `https://marketplace.visualstudio.com/items?itemName=<publisher-id>.coding-activity-tracker`.

## Open VSX (Cursor, VSCodium, Windsurf)

These editors install extensions from Open VSX, not the Microsoft Marketplace. To be listed there too:

1. Sign in at <https://open-vsx.org> with GitHub, sign the publisher agreement, and create an access token.
2. Run `npx ovsx create-namespace <publisher-id> -p <token>` once.
3. For each release, run `npx ovsx publish coding-activity-tracker-x.y.z.vsix -p <token>`.

## Note on the extension ID

The data folder is named after the extension ID (`<publisher>.coding-activity-tracker`). Builds made with the old `local-dev` publisher keep their data in `globalStorage/local-dev.coding-activity-tracker/`. To keep that history, copy its `activity.json` into the new folder before first use of the published version.
