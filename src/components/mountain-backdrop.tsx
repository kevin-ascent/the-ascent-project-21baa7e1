import sunsetMountainsAsset from "@/assets/sunset-mountains.jpg.asset.json";

/**
 * Fixed sunset-mountain backdrop used behind every page of the site.
 * Sits behind normal-flow content (negative z-index) and darkens the photo
 * so text and cards stay readable.
 */
export function MountainBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <img
        src={sunsetMountainsAsset.url}
        alt=""
        className="h-full w-full object-cover object-center"
      />
      <div className="absolute inset-0 bg-background/55" />
      <div className="absolute inset-0 bg-gradient-to-b from-background/70 via-background/40 to-background" />
    </div>
  );
}
