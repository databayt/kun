// Redirects https://kun.databayt.org/download/<file> to the latest Machine release asset.
//   /download/mac | windows | linux-appimage | linux-deb
// The page at /<lang>/download starts these automatically for the visitor's OS.

const RELEASE = "https://github.com/databayt/machine/releases/latest/download";

const ASSETS: Record<string, string> = {
  mac: "Kun-mac.dmg",
  windows: "Kun-windows-x64-setup.exe",
  "linux-appimage": "Kun-linux-x86_64.AppImage",
  "linux-deb": "Kun-linux-amd64.deb",
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
): Promise<Response> {
  const { file } = await params;
  const asset = Object.hasOwn(ASSETS, file) ? ASSETS[file] : undefined;
  if (!asset) return new Response("Not found", { status: 404 });

  return new Response(null, {
    status: 302,
    headers: {
      Location: `${RELEASE}/${asset}`,
      "Cache-Control": "public, max-age=60",
    },
  });
}
