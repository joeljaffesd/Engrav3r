# Engrav3r
## A Web-Based CAD Tool for Engraving Images into 3D Models

![Project Preview](media/title1.png)

---

# Motivation

Existing workflows for engraving images into 3D models are limited:

- **Slicer-based tools** are tied to specific toolpaths and manufacturing processes, restricting flexibility
- **Traditional CAD programs** provide powerful Boolean operations, but workflows for applying image-based textures are bulky and awkward
- **Mesh editors like Blender** can displace geometry based on images, but this often compromises model integrity, creating non-manifold geometry unsuitable for manufacturing

**Engrav3r** aims to provide a streamlined, web-based solution that combines the best of these approaches.

<img src="media/text2Sketch.png" width="50%">

---
# Inspiration

Engrav3r draws from several innovative projects:

- **[QRCode2STL](https://qrcode2stl.printer.tools/)** – Generates 3D printable QR codes as STL files
- **[Voronoi.FCMacro](https://github.com/reox/FreeCAD_macros/blob/master/Voronoi.FCMacro)** – FreeCAD macro for creating Voronoi patterns on model surfaces
- **[Fuzzyficator](https://github.com/TengerTechnologies/Fuzzyficator)** – Tool for adding generative fuzzy textures to 3D models
- **[Formlabs Texture Engine](https://formlabs.com/meshy/)** – Commercial solution for applying textures to CAD models for resin printing

These tools enable users to add textures to model faces either generatively or via input images—Engrav3r extends this concept with an intuitive web interface.

<div style="display:flex; gap:1rem; justify-content:center; align-items:flex-start; margin-top:1rem;">
	<figure style="max-width:48%; text-align:center; margin:0;">
		<img src="media/qr2stl.png" alt="QRCode2STL" style="width:100%; height:auto; display:block; margin:0 auto;" />
		<figcaption>QRCode2STL</figcaption>
	</figure>
	<figure style="max-width:48%; text-align:center; margin:0;">
		<img src="media/formlabsTexEngine.png" alt="Formlabs Texture Engine" style="width:100%; height:auto; display:block; margin:0 auto;" />
		<figcaption>Formlabs Texture Engine</figcaption>
	</figure>
</div>

---

# Implementation

**Cascade Studio** is a browser-based CAD application built on the OpenCASCADE geometry kernel—the same powerful B-Rep engine that powers FreeCAD.

Engrav3r is a **fork of Cascade Studio** with the following extensions:

- ✅ Fixed STL/STEP model import
- ✅ Removed code editor for simplified UX
- ✅ Added interactive face selection ("place on face")
- 🔧 Custom engraving dialogue and depth controls (in progress)

This architecture provides solid CAD foundations while enabling rapid web-based iteration.

![](media/implementation1.gif)

---

# Challenges

<img src="media/challenges1.png" width="50%">

The core technical challenge lies in the **B-Rep vs. Mesh dichotomy**:

| B-Rep (Boundary Representation) | Mesh |
|--------------------------------|------|
| Mathematically precise surfaces | Discrete triangular approximation |
| Perfect for Boolean operations | Good for rendering and displacement |
| Used by CAD kernels like OpenCASCADE | Used by graphics software like Blender |

**The Problem:** Image data is raster-based and maps naturally onto mesh vertices for displacement. However, B-Rep models don't have vertices in the traditional sense—they have parametric surfaces.

**The Approach:** Converting image data into operations that can cleanly "cut" into B-Rep surfaces while maintaining geometric integrity and watertight manifold properties.

---

# Open Discussion

- Questions?
- Feedback?
- Ideas for future development?
