# Exterior Studio: public reference and code mapping

## What was observable

The public reference checked was [ArchInterior](https://app.archinterior.ai/). The homepage showed a logo and loading placeholders. The `/exterior` page showed the app shell and a tool menu, but its main content did not load. No sign-in or protected route was accessed.

Visible menu labels were Interior, Exterior, Landscape, Sketch to Image, Enhance, Text to Image, Virtual Staging, Style Transfer, Magic Edit, Image to Video, and Furniture Search. These labels identify categories only; their interactions and actual workflows could not be verified.

## Mapping to this codebase

| Reference observation | Existing Elevation Studio capability |
| --- | --- |
| Exterior | `/exterior` is an authenticated, designer-facing entry to the supported exterior workflow. |
| Add building references | Project inputs accept floor plans, facade photos, and supported 3D models. |
| Review building | Structure analysis and designer confirmation establish the geometry used by downstream designs. |
| Generate and refine | The elevation gallery generates geometry-aware facade concepts; the 3D workspace supports editing and comparison. |
| AI image preview | An optional structure-conditioned concept render exists and reports when its provider is not configured. |
| Other visible tool categories | No equivalent feature is claimed or added here because their screens were unavailable and this codebase has no corresponding implementation. |

The new hub reuses the existing project list, role checks, upload APIs, structure-confirmation rules, elevation generator, and 3D editor. It does not duplicate Arch branding, assets, or copy. See [AI_PIPELINE.md](AI_PIPELINE.md) for the verified limits of analysis and image generation.
