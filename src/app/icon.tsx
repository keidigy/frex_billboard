import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const size = { width: 128, height: 128 };
export const contentType = "image/png";

export default async function Icon() {
  const logo = await readFile(join(process.cwd(), "src/app/frex.jpg"));
  // Center the eye and bars at (320, 325) in the original 640px artwork.
  return new ImageResponse(
    <div style={{
      ...size,
      borderRadius: 64,
      backgroundImage: `url(data:image/jpeg;base64,${logo.toString("base64")})`,
      backgroundSize: "192px 192px",
      backgroundPosition: "-32px -33.5px",
    }} />,
    size,
  );
}
