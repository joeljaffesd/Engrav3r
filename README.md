# Engrav3r
Tool for engraving 3D models

## About
engrav3r is inspired by tools like [QRCode2STL](https://qrcode2stl.printer.tools/), 
[Voronoi.FCMacro](https://github.com/reox/FreeCAD_macros/blob/master/Voronoi.FCMacro),
[Fuzzyficator](https://github.com/TengerTechnologies/Fuzzyficator), and
[Formlabs Texture Engine](https://formlabs.com/meshy/?srsltid=AfmBOooU1wTUx_7lN6mD4Oi1x5s9t5iKYNmWOjUpK1NePcL4GtZAPVoB),
which enable users to add textures to the faces of their 3D models either generatively or via some input.

Engrav3r's goal is to allow users to imprint detailed textures onto their models from SVG or PNG files via an intuitive, fast web app.
Users will be able to upload an image of appropriate type, select planar faces ala a "place on face" tool seen in slicer applications, 
and easily control the depth of imprint.

## Implementation
Engrav3r is a fork of [CascadeStudio](https://github.com/zalo/CascadeStudio), a js-based CAD tool using the same geometry kernel as FreeCAD. It's an awesome project. You should check it out. 

The primary changes I added were:
- Fix STL/STEP import
- Remove code editor
- Add face selection 
- TODO Add custom dialogue for engraving stuff