# Optional Sample Blueprint PDFs

Place optional large sample blueprint PDFs (such as `suresh-2-BHK-Smart-Home-blueprint.pdf`) in this directory to run the local full-blueprint integration tests.

Large `*.pdf` files in this folder are gitignored so the repository stays lightweight. You can also point `SAMPLE_BLUEPRINT_DIR` to another folder containing the sample PDFs. When the sample PDF is absent, those tests are automatically skipped (`pytest.skip` / `skipif`).
