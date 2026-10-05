---
name: flavors
description: Gemba Factory rules for Flutter flavors in multi-brand apps, and the procedure for adding a new brand flavor - entry points per brand and environment, flavor config, Android product flavors, iOS schemes, Firebase files and brand assets. Use when asked to add a brand or flavor, or before changing entry points (main_*.dart), flavor config, application ids or build commands.
argument-hint: "[app] [brand-slug] [brand-name] [tenant-id]"
---

# Flutter flavors

Read the app's `CLAUDE.md` first: it lists the current flavors, the application id pattern and
the API URLs. Use an existing flavor in the same app as the template for everything below.

## Rules
- A flavor is a brand.
- Each flavor has one entry point per environment: `lib/main_{brand}.dart` for staging and
  `lib/main_{brand}_prod.dart` for production.
- Tenant id, slug, API URL, error-reporting configuration and feature switches are **baked into
  the entry point**: no `.env`, no `--dart-define`, no runtime switch.
- A brand's tenant id can differ between staging and production. Verify it against the target
  API; never copy it from seed data or from the other environment.
- Application id follows the project's pattern (for example `com.{company}.{brand}.{app}`);
  the display name is set per flavor in the Android Gradle file.
- Always run and build with both `--flavor {brand}` and `-t lib/main_{brand}[_prod].dart`.
  Flutter flavors exist only on Android and iOS: desktop builds take `-t` alone.
- Whether a brand's colours and fonts are applied as the app theme is a per-app decision.
  Operational apps often keep a fixed palette so that status colours mean the same everywhere,
  and receive branding only as content (logo, name). Check before theming.

## Adding a flavor: $ARGUMENTS

Arguments: app, brand slug (lowercase, no spaces), display name, tenant id. Ask for any that are
missing, and for the tenant id in **each** environment.

1. **Flavor config**: add the brand to the flavor enum or config, following the existing ones.
2. **Entry points**: create `lib/main_{slug}.dart` and `lib/main_{slug}_prod.dart` by copying an
   existing brand's pair and changing the tenant id, slug, app name and per-brand keys. Keep each
   environment's API URL as in the template.
3. **Android**: add the product flavor in `android/app/build.gradle(.kts)` with its application
   id and `app_name` resource value.
4. **Firebase, if the app uses it**: the files come from the Firebase console and cannot be
   generated. Create the folder `android/app/src/{slug}/` and tell the user to add
   `google-services.json` there, and `GoogleService-Info.plist` for iOS.
5. **iOS**: schemes and build configurations are created in Xcode. Give the user the steps:
   duplicate an existing scheme as `{slug}`, add `Debug-{slug}`, `Profile-{slug}` and
   `Release-{slug}` configurations, set the bundle identifier, add the plist.
6. **Assets**: create `assets/flavors/{slug}/` and tell the user which images are needed
   (launcher icon 1024×1024, adaptive icon foreground and background, splash), matching the
   existing flavors. Add the launcher-icon configuration for the flavor.
7. **Documentation**: add the flavor to the list in the app's `CLAUDE.md`.
8. **Verify**:
   ```bash
   flutter build apk --flavor {slug} -t lib/main_{slug}.dart --debug
   ```

Report what was created, and list separately what the user still has to supply (Firebase files,
Xcode steps, images, production tenant id). Do not describe the flavor as ready while any of
those is missing.
