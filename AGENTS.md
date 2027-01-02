# wc_payment agent guidance

Before repository work, read and follow [.agents/skills/wc-payment-git-workflow/SKILL.md](.agents/skills/wc-payment-git-workflow/SKILL.md), including branch, owner review, milestone, artifact isolation, and closeout requirements.

For implementation and independent review, apply the [engineering standard](docs/engineering.md) and the [engineering review skill](.agents/skills/wc-payment-engineering-review/SKILL.md).

## Diagram readability (required)

Apply these rules whenever creating or changing project diagrams, including Mermaid in documentation:

- Make diagrams readable at default zoom in the normal GitHub document view on both desktop and narrow mobile viewports (approximately 360–390 px). Readers must not need to zoom or pan to understand the diagram; a full-size link is optional, never the only usable view. Ordinary vertical scrolling is acceptable.
- Prefer vertical or compact flows with short, descriptive labels. Split dense diagrams into focused overview/detail views or use supporting tables. Keep labels, arrows, direction, dependencies and boundaries accurate; readability must not change the meaning or imply relationships that do not exist.
- Before presenting the result or marking its PR ready for review, validate diagram syntax and inspect the actual rendered documentation through the reader's entry point at representative desktop and mobile widths. Check label legibility, clipping, arrow/label overlap, horizontal overflow and viewer controls that may obscure content. Source inspection or a passing syntax check alone is insufficient.
- Iterate on illegible diagrams and repeat the affected rendering checks. Report the tested entry point and viewport sizes, plus any verification limitations. If the actual renderer or device is unavailable, use the closest available preview, state what remains unverified, and do not claim full rendering verification.
- Use synthetic examples and follow all privacy and secret-handling rules in diagrams, screenshots and validation evidence. Keep temporary evidence under the configured project development root, following the linked workflow's artifact rules; never publish local paths, secrets or private payment/customer data.
