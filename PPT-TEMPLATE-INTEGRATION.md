# VEBS /ppt template integration

- `patches/pptReport-template-fix.js`: safe PowerPoint text replacement with DrawingML line breaks.
- Required template path: `templates/Performance_Review_Jatim5_Executive_Summary_Style.pptx`.

The PPTX binary is not included in this commit because the available GitHub write action accepts UTF-8 text only. Keep `pptReport.js` template path unchanged. Do not deploy until the PPTX is present and `/ppt` output has been tested.
