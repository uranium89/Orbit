# Artifact signing status and operator procedure

Status (2026-12-21): **UNSIGNED. No signing identity or signing tooling is available in this
environment.** No signature was produced or claimed. This document records the inventory, the
integrity checks that were actually run, and the exact procedure an operator with a signing
identity must follow.

Related: [#55](https://github.com/uranium89/Orbit/issues/55) (go-live evidence gaps),
[#29](https://github.com/uranium89/Orbit/issues/29) (GO/NO-GO), [desktop-release.md](../desktop-release.md).

## Inventory (facts only, no secret values read or printed)

| Item                                       | Command                                                                                                                             | Result                                     |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| GPG binary                                 | `command -v gpg`                                                                                                                    | available (`/usr/bin/gpg`)                 |
| GPG secret/public keys                     | `gpg --list-secret-keys` / `--list-keys`                                                                                            | **0 secret keys, 0 public keys**           |
| OpenSSL                                    | `command -v openssl`                                                                                                                | available (`/usr/bin/openssl`)             |
| cosign / minisign / signify                | `command -v ...`                                                                                                                    | **missing**                                |
| debsign / dpkg-sig / rpm / appimagetool    | `command -v ...`                                                                                                                    | **missing**                                |
| Signing-related environment variable names | `env \| cut -d= -f1` filtered for `CSC_`, `APPLE_`, `WIN_CSC`, `AZURE_`, `GPG_`, `COSIGN_`, `SIGN_`, `*_SIGNING`, `*_CERT`, `*_KEY` | **none set**                               |
| electron-builder signing configuration     | `apps/desktop/electron-builder.yml`                                                                                                 | **none** (Linux AppImage/deb targets only) |

The desktop release runbook already states the same limitation: the AppImage and deb are trusted
through SHA-256 checksums and recorded source provenance, **not** a cryptographic signature.

## Integrity verification that was actually run

From a clean directory containing only `SHA256SUMS`, `MANIFEST.json` and hard links to the
published files (no `.env`, no build tree):

```sh
mkdir /tmp/orbit-clean-verify && cd /tmp/orbit-clean-verify
cp /path/to/release/SHA256SUMS /path/to/release/MANIFEST.json .
while read -r _ name; do ln "/path/to/release/$name" "$name"; done < SHA256SUMS
sha256sum -c SHA256SUMS
```

Result: **PASS**, 7/7 artifacts OK (`.env.example`, both desktop installers, both Compose files,
the image archive and the source archive).

Provenance (manifest source commit vs current HEAD; `--allow-ancestor` is needed because the bundle
was built at `47effbc`, which is an ancestor of the current main merge commit):

```sh
node scripts/release.mjs verify --staging release --allow-ancestor
# PASS 0.1.0-rc.6: 7 artifacts match SHA256SUMS and MANIFEST.json; provenance 47effbcecd15.
```

This proves the files are the ones recorded in the manifest and that the manifest points at a real
Orbit revision. It does **not** prove who built them: anyone able to replace both the files and the
manifest could produce a self-consistent bundle. A signature closes that gap.

## Operator procedure to sign a release bundle

Do this on a controlled signing machine, with the private key never copied into CI or the
repository. Only the public key and detached signature are published.

1. **Decide the signing scope** and record it in the release issue: release bundle checksums,
   desktop installers, container image digests, or a subset.
2. **Use an organizational key.** Import or generate the release key per your key policy, keep the
   private key offline or in a hardware token, and set an expiry. Publish the fingerprint
   out-of-band (release notes, website, signed email).
3. **Sign the checksum file** (covers every artifact listed in it):

   ```sh
   gpg --armor --detach-sign --output SHA256SUMS.asc SHA256SUMS
   gpg --verify SHA256SUMS.asc SHA256SUMS          # must report a good signature
   ```

4. **Optionally sign artifacts individually** where the tooling supports it: deb with
   `debsign`/`dpkg-sig` (install `devscripts`/`dpkg-sig`), AppImage with `appimagetool --sign` or a
   second detached signature, containers with `cosign sign <image@digest>` (and an attestation if
   your policy requires it). Record the tool name and version.
5. **Publish** `SHA256SUMS`, `SHA256SUMS.asc`, `MANIFEST.json`, the public key (or its
   fingerprint plus a keyserver/URL) and the release notes together.
6. **Consumer verification order:**

   ```sh
   gpg --verify SHA256SUMS.asc SHA256SUMS
   sha256sum -c SHA256SUMS
   # images, if signed: cosign verify <image@digest>
   ```

7. **If no identity exists**, the product owner must record an explicit acceptance of unsigned
   distribution in [#29](https://github.com/uranium89/Orbit/issues/29). Until then the signing
   acceptance criterion in [#55](https://github.com/uranium89/Orbit/issues/55) stays open.

## Signing checklist

- [ ] Signing scope recorded in the release issue
- [ ] Release key fingerprint published out-of-band
- [ ] `SHA256SUMS.asc` created and verified
- [ ] Desktop installer signatures created (if in scope) and verified
- [ ] Container image digest signatures created (if in scope) and verified
- [ ] Public key and signatures attached to the release distribution
- [ ] Consumer verification steps tested from a clean directory
- [ ] Product-owner acceptance recorded if distribution remains unsigned

**NOT RUN here:** every unchecked item. Only the checksum and provenance verification above was
executed, and it is not a signature.
