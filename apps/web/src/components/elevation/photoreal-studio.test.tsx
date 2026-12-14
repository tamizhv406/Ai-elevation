import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui";
import { PhotorealStudioModal } from "./photoreal-studio";

describe("PhotorealStudioModal", () => {
  it("renders nothing when closed", () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <PhotorealStudioModal
          open={false}
          onClose={vi.fn()}
          elevationId="el_1"
          elevationName="Modern Villa"
          projectName="Villa Project"
          initialMood="daylight"
          sourceDataUrl={null}
          onRecapture={vi.fn().mockResolvedValue(null)}
        />
      </ToastProvider>,
    );
    expect(html).not.toContain('data-testid="photoreal-studio-modal"');
    expect(html).not.toContain('role="dialog"');
  });

  it("renders controls, lock strength slider, and captured snapshot preview when open", () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <PhotorealStudioModal
          open
          onClose={vi.fn()}
          elevationId="el_1"
          elevationName="Modern Villa"
          projectName="Villa Project"
          initialMood="golden_hour"
          sourceDataUrl="data:image/png;base64,AAA"
          onRecapture={vi.fn().mockResolvedValue(null)}
        />
      </ToastProvider>,
    );

    expect(html).toContain('data-testid="photoreal-studio-modal"');
    expect(html).toContain("Photorealistic Render Studio");
    expect(html).toContain("Golden Hour");
    expect(html).toContain("Indian Residential");
    expect(html).toContain("Structure Lock Strength");
    expect(html).toContain("82%");
    expect(html).toContain("Render Photoreal View");
    expect(html).toContain("Re-capture Current 3D Angle");
    expect(html).toContain("Captured 3D Camera Angle (Ready to Render)");
    expect(html).toContain('src="data:image/png;base64,AAA"');
  });
});
