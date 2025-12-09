// This file governs the 3D Viewport which displays the 3D Model
// It is also in charge of saving to STL and OBJ

/** Create the base class for a 3D Viewport.
 *  This includes the floor, the grid, the fog, the camera, and lights */
var Environment = function (goldenContainer) {
  this.goldenContainer = goldenContainer;

  this.initEnvironment = function () {
    // Get the current Width and Height of the Parent Element
    this.parentWidth = this.goldenContainer.width;
    this.parentHeight = this.goldenContainer.height;

    // Create the Canvas and WebGL Renderer
    this.curCanvas = document.createElement('canvas');
    this.goldenContainer.getElement().get(0).appendChild(this.curCanvas);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.curCanvas, antialias: true, webgl2: false });
    this.renderer.setPixelRatio(window.devicePixelRatio); this.renderer.setSize(this.parentWidth, this.parentHeight);
    this.goldenContainer.on('resize', this.onWindowResize.bind(this));

    // Create the Three.js Scene
    this.scene = new THREE.Scene();
    this.backgroundColor = 0x222222; //0xa0a0a0
    this.scene.background = new THREE.Color(this.backgroundColor);
    this.scene.fog = new THREE.Fog(this.backgroundColor, 200, 600);

    this.camera = new THREE.PerspectiveCamera(45, 1, 1, 5000);
    //new THREE.OrthographicCamera(300 / - 2, 300 / 2, 300 / 2, 300 / - 2, 1, 1000);
    // Consider an Orthographic Camera.  It doesn't look so hot with the Matcap Material.
    this.camera.position.set(50, 100, 150);
    this.camera.lookAt(0, 45, 0);
    this.camera.aspect = this.parentWidth / this.parentHeight;
    this.camera.updateProjectionMatrix();

    // Create two lights to evenly illuminate the model and cast shadows
    this.light = new THREE.HemisphereLight(0xffffff, 0x444444);
    this.light.position.set(0, 200, 0);
    this.light2 = new THREE.DirectionalLight(0xbbbbbb);
    this.light2.position.set(6, 50, -12);
    this.light2.castShadow = true;
    this.light2.shadow.camera.top = 200;
    this.light2.shadow.camera.bottom = -200;
    this.light2.shadow.camera.left = -200;
    this.light2.shadow.camera.right = 200;
    //this.light2.shadow.radius        =  32;
    this.light2.shadow.mapSize.width = 128;
    this.light2.shadow.mapSize.height = 128;
    this.scene.add(this.light);
    this.scene.add(this.light2);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    //this.scene.add(new THREE.CameraHelper(this.light2.shadow.camera));

    // Set up the orbit controls used for Cascade Studio
    this.controls = new THREE.OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 45, 0);
    this.controls.panSpeed = 2;
    this.controls.zoomSpeed = 1;
    this.controls.screenSpacePanning = true;
    this.controls.update();

    // Keep track of the last time the scene was interacted with
    // This allows for lazy rendering to reduce power consumption
    this.controls.addEventListener('change', () => this.viewDirty = true);
    this.isVisible = true; this.viewDirty = true;
    this.time = new THREE.Clock();
    this.time.autoStart = true;
    this.lastTimeRendered = 0.0;

    this.goldenContainer.layoutManager.eventHub.emit('Start');
  }

  // Resize the container, canvas, and renderer when the window resizes
  this.onWindowResize = function () {
    this.goldenContainer.layoutManager.updateSize(window.innerWidth, window.innerHeight -
      document.getElementsByClassName('topnav')[0].offsetHeight);
    this.camera.aspect = this.goldenContainer.width / this.goldenContainer.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.goldenContainer.width, this.goldenContainer.height);
    this.renderer.render(this.scene, this.camera);
    this.viewDirty = true;
  }

  // Initialize the Environment!
  this.initEnvironment();
}

/** This "inherits" from Environment (by including it as a sub object) */
var CascadeEnvironment = function (goldenContainer) {
  this.active = true;
  this.goldenContainer = goldenContainer;
  this.environment = new Environment(this.goldenContainer);

  // State for the Hover Highlighting
  this.raycaster = new THREE.Raycaster();
  this.highlightedObj = null;
  this.fogDist = 200;

  // State for the Handles
  this.handles = [];
  this.gizmoMode = "translate";
  this.gizmoSpace = "local";

  // Load the Shiny Dull Metal Matcap Material
  this.loader = new THREE.TextureLoader(); this.loader.setCrossOrigin('');
  this.matcap = this.loader.load('./textures/dullFrontLitMetal.png', (tex) => { this.environment.viewDirty = true; });
  this.matcapMaterial = new THREE.MeshMatcapMaterial({
    color: new THREE.Color(0xf5f5f5),
    matcap: this.matcap,
    polygonOffset: true, // Push the mesh back for line drawing
    polygonOffsetFactor: 2.0,
    polygonOffsetUnits: 1.0
  });

  // A callback to load the Triangulated Shape from the Worker and add it to the Scene
  messageHandlers["combineAndRenderShapes"] = ([[facelist, edgelist], sceneOptions]) => {
    console.log("=== combineAndRenderShapes received ===");
    console.log("Facelist:", facelist ? facelist.length + " faces" : "null");
    console.log("Edgelist:", edgelist ? edgelist.length + " edges" : "null");
    console.log("SceneOptions:", sceneOptions);

    window.workerWorking = false;     // Untick this flag to allow Evaluations again
    if (!facelist) {
      console.log("No facelist, returning early");
      return;
    }  // Do nothing if the results are null

    // Clear engraving overlay when loading new model
    if (this.engravingFaceOverlay) {
      this.mainObject.remove(this.engravingFaceOverlay);
      this.engravingFaceOverlay = null;
      this.engravingSelectedFaceIndex = -1;

      // Hide the indicator
      const indicator = document.getElementById('engravingIndicator');
      if (indicator) {
        indicator.classList.remove('visible');
      }
    }

    // The old mainObject is dead!  Long live the mainObject!
    this.environment.scene.remove(this.mainObject);

    this.environment.scene.remove(this.groundMesh);
    if (sceneOptions.groundPlaneVisible) {
      // Create the ground mesh
      this.groundMesh = new THREE.Mesh(new THREE.PlaneBufferGeometry(2000, 2000),
        new THREE.MeshPhongMaterial({
          color: 0x080808, depthWrite: true, dithering: true,
          polygonOffset: true, // Push the mesh back for line drawing
          polygonOffsetFactor: 6.0, polygonOffsetUnits: 1.0
        }));
      this.groundMesh.position.y = -0.1;
      this.groundMesh.rotation.x = - Math.PI / 2;
      this.groundMesh.receiveShadow = true;
      this.environment.scene.add(this.groundMesh);
    }

    this.environment.scene.remove(this.grid);
    if (sceneOptions.gridVisible) {
      // Create the Ground Grid; one line every 100 units
      this.grid = new THREE.GridHelper(2000, 20, 0xcccccc, 0xcccccc);
      this.grid.position.y = -0.01;
      this.grid.material.opacity = 0.3;
      this.grid.material.transparent = true;
      this.environment.scene.add(this.grid);
    }

    this.mainObject = new THREE.Group();
    this.mainObject.name = "shape";
    this.mainObject.rotation.x = -Math.PI / 2;

    // Add Triangulated Faces to Object
    let vertices = [], normals = [], triangles = [], uvs = [], colors = []; let vInd = 0; let globalFaceIndex = 0;
    facelist.forEach((face) => {
      // Copy Vertices into three.js Vector3 List
      vertices.push(...face.vertex_coord);
      normals.push(...face.normal_coord);
      uvs.push(...face.uv_coord);

      // Sort Triangles into a three.js Face List
      for (let i = 0; i < face.tri_indexes.length; i += 3) {
        triangles.push(
          face.tri_indexes[i + 0] + vInd,
          face.tri_indexes[i + 1] + vInd,
          face.tri_indexes[i + 2] + vInd);
      }

      // Use Vertex Color to label this face's indices for raycast picking
      for (let i = 0; i < face.vertex_coord.length; i += 3) {
        colors.push(face.face_index, globalFaceIndex, 0);
      }

      globalFaceIndex++;
      vInd += face.vertex_coord.length / 3;
    });

    // Compile the connected vertices and faces into a model
    // And add to the scene
    let geometry = new THREE.BufferGeometry();
    geometry.setIndex(triangles);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('uv2', new THREE.Float32BufferAttribute(uvs, 2));

    // Add highlight color attribute for per-face highlighting
    let highlightColors = new Float32Array(vertices.length); // RGB for each vertex
    for (let i = 0; i < highlightColors.length; i++) {
      highlightColors[i] = 1.0; // Default white (no tint)
    }
    geometry.setAttribute('highlightColor', new THREE.Float32BufferAttribute(highlightColors, 3));

    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();

    // Clone the material and enable vertex colors for face highlighting
    let faceMaterial = this.matcapMaterial.clone();

    // Modify the shader to support highlight colors
    faceMaterial.onBeforeCompile = function (shader) {
      // Add highlight color attribute to vertex shader
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        attribute vec3 highlightColor;
        varying vec3 vHighlightColor;`
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vHighlightColor = highlightColor;`
      );

      // Apply highlight color in fragment shader
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vHighlightColor;`
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= vHighlightColor;`
      );
    };

    let model = new THREE.Mesh(geometry, faceMaterial);
    model.castShadow = true;
    model.name = "Model Faces";
    model.highlightColors = highlightColors;

    // Add face highlighting methods similar to edge highlighting
    model.highlightFaceAtIndex = function (faceIndex) {
      // Reset all highlights
      for (let i = 0; i < this.highlightColors.length; i += 3) {
        this.highlightColors[i] = 1.0;     // R
        this.highlightColors[i + 1] = 1.0; // G
        this.highlightColors[i + 2] = 1.0; // B
      }

      // Highlight the specific face in green
      if (faceIndex >= 0) {
        const colorAttr = this.geometry.attributes.color;
        for (let i = 0; i < colorAttr.count; i++) {
          const storedFaceIndex = colorAttr.getX(i);
          if (storedFaceIndex === faceIndex) {
            this.highlightColors[i * 3] = 0.0;     // R
            this.highlightColors[i * 3 + 1] = 1.0; // G (green)
            this.highlightColors[i * 3 + 2] = 0.0; // B
          }
        }
      }

      this.geometry.setAttribute('highlightColor', new THREE.Float32BufferAttribute(this.highlightColors, 3));
      this.geometry.attributes.highlightColor.needsUpdate = true;
    }.bind(model);

    model.clearHighlights = function () {
      this.highlightFaceAtIndex(-1);
    }.bind(model);

    this.mainObject.add(model);
    //End Adding Triangulated Faces

    // Add Highlightable Edges to Object
    // This wild complexity is what allows all of the lines to be drawn in a single draw call
    // AND highlighted on a per-edge basis by the mouse hover.  On the docket for refactoring.
    let lineVertices = []; let globalEdgeIndices = [];
    let curGlobalEdgeIndex = 0; let edgeVertices = 0;
    let globalEdgeMetadata = {}; globalEdgeMetadata[-1] = { start: -1, end: -1 };
    edgelist.forEach((edge) => {
      let edgeMetadata = {};
      edgeMetadata.localEdgeIndex = edge.edge_index;
      edgeMetadata.start = globalEdgeIndices.length;
      for (let i = 0; i < edge.vertex_coord.length - 3; i += 3) {
        lineVertices.push(new THREE.Vector3(edge.vertex_coord[i],
          edge.vertex_coord[i + 1],
          edge.vertex_coord[i + 2]));

        lineVertices.push(new THREE.Vector3(edge.vertex_coord[i + 3],
          edge.vertex_coord[i + 1 + 3],
          edge.vertex_coord[i + 2 + 3]));
        globalEdgeIndices.push(curGlobalEdgeIndex); globalEdgeIndices.push(curGlobalEdgeIndex);
        edgeVertices++;
      }
      edgeMetadata.end = globalEdgeIndices.length - 1;
      globalEdgeMetadata[curGlobalEdgeIndex] = edgeMetadata;
      curGlobalEdgeIndex++;
    });

    let lineGeometry = new THREE.BufferGeometry().setFromPoints(lineVertices);
    let lineColors = []; for (let i = 0; i < lineVertices.length; i++) { lineColors.push(0, 0, 0); }
    lineGeometry.setAttribute('color', new THREE.Float32BufferAttribute(lineColors, 3));
    let lineMaterial = new THREE.LineBasicMaterial({
      color: 0xffffff, linewidth: 1.5, vertexColors: true
    });
    let line = new THREE.LineSegments(lineGeometry, lineMaterial);
    line.globalEdgeIndices = globalEdgeIndices;
    line.name = "Model Edges";
    line.lineColors = lineColors;
    line.globalEdgeMetadata = globalEdgeMetadata;
    line.highlightEdgeAtLineIndex = function (lineIndex) {
      let edgeIndex = lineIndex >= 0 ? this.globalEdgeIndices[lineIndex] : lineIndex;
      let startIndex = this.globalEdgeMetadata[edgeIndex].start;
      let endIndex = this.globalEdgeMetadata[edgeIndex].end;
      for (let i = 0; i < this.lineColors.length; i++) {
        let colIndex = Math.floor(i / 3);
        this.lineColors[i] = (colIndex >= startIndex && colIndex <= endIndex) ? 1 : 0;
      }
      this.geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.lineColors, 3));
      this.geometry.colorsNeedUpdate = true;
    }.bind(line);
    line.getEdgeMetadataAtLineIndex = function (lineIndex) {
      return this.globalEdgeMetadata[this.globalEdgeIndices[lineIndex]];
    }.bind(line);
    line.clearHighlights = function () {
      return this.highlightEdgeAtLineIndex(-1);
    }.bind(line);
    this.mainObject.add(line);
    // End Adding Highlightable Edges

    // Expand fog distance to enclose the current object; always expand
    //  otherwise you can lose the object if it gets smaller again)
    this.boundingBox = new THREE.Box3().setFromObject(this.mainObject);
    this.fogDist = Math.max(this.fogDist, this.boundingBox.min.distanceTo(this.boundingBox.max) * 1.5);
    this.environment.scene.fog = new THREE.Fog(this.environment.backgroundColor, this.fogDist, this.fogDist + 400);

    this.environment.scene.add(this.mainObject);
    this.environment.viewDirty = true;
    console.log("Generation Complete!");
  }

  // A callback to render STL meshes directly without OpenCascade
  messageHandlers["renderSTLMesh"] = ({ meshData, sceneOptions }) => {
    window.workerWorking = false;

    console.log("Rendering STL mesh directly with Three.js");

    // Remove old objects
    this.environment.scene.remove(this.mainObject);

    // Handle ground plane
    this.environment.scene.remove(this.groundMesh);
    if (sceneOptions.groundPlaneVisible) {
      this.groundMesh = new THREE.Mesh(new THREE.PlaneBufferGeometry(2000, 2000),
        new THREE.MeshPhongMaterial({
          color: 0x080808, depthWrite: true, dithering: true,
          polygonOffset: true,
          polygonOffsetFactor: 6.0, polygonOffsetUnits: 1.0
        }));
      this.groundMesh.position.y = -0.1;
      this.groundMesh.rotation.x = - Math.PI / 2;
      this.groundMesh.receiveShadow = true;
      this.environment.scene.add(this.groundMesh);
    }

    // Handle grid
    this.environment.scene.remove(this.grid);
    if (sceneOptions.gridVisible) {
      this.grid = new THREE.GridHelper(2000, 20, 0xcccccc, 0xcccccc);
      this.grid.position.y = -0.01;
      this.grid.material.opacity = 0.3;
      this.grid.material.transparent = true;
      this.environment.scene.add(this.grid);
    }

    // Create main object
    this.mainObject = new THREE.Group();
    this.mainObject.name = "stl-mesh";
    this.mainObject.rotation.x = -Math.PI / 2;

    // Create geometry from STL data
    let geometry = new THREE.BufferGeometry();
    console.log(`Loading STL with ${meshData.vertices.length / 3} vertices and ${meshData.vertices.length / 9} triangles...`);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(meshData.vertices, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(meshData.normals, 3));
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();

    // Perform planar face detection in worker thread to avoid UI freeze
    console.log("► Detecting planar faces in STL mesh (in worker thread)...");

    const faceDetectionWorker = new Worker('./js/CADWorker/STLFaceDetectionWorker.js');

    faceDetectionWorker.onmessage = (event) => {
      const { type, step, details, faces, faceIds } = event.data;

      if (type === 'progress') {
        console.log(`  • ${step}${details ? ': ' + details : ''}`);
      } else if (type === 'complete') {
        console.log(`✓ Face detection complete: ${faces.length} planar faces detected`);
        faceDetectionWorker.terminate();

        // Add face IDs to geometry
        const colors = new Float32Array(faceIds.length * 3);
        for (let i = 0; i < faceIds.length; i++) {
          colors[i * 3] = faceIds[i];
          colors[i * 3 + 1] = 0;
          colors[i * 3 + 2] = 0;
        }
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

        this.completeSTLRendering(geometry, meshData, sceneOptions, faces.length);
      }
    };

    // Transfer data to worker
    faceDetectionWorker.postMessage({
      vertices: meshData.vertices,
      normals: meshData.normals
    });
  }

  /**
   * Complete STL rendering after face detection is done
   */
  this.completeSTLRendering = (geometry, meshData, sceneOptions, numDetectedFaces) => {
    let model = new THREE.Mesh(geometry, this.matcapMaterial);
    model.castShadow = true;
    model.name = "STL Model";

    // Add face highlighting methods (same as STEP files)
    let highlightColors = new Float32Array(meshData.vertices.length); // RGB for each vertex
    for (let i = 0; i < highlightColors.length; i++) {
      highlightColors[i] = 1.0; // Default white (no tint)
    }
    geometry.setAttribute('highlightColor', new THREE.Float32BufferAttribute(highlightColors, 3));

    // Clone the material and enable vertex colors for face highlighting
    let faceMaterial = this.matcapMaterial.clone();

    // Modify the shader to support highlight colors
    faceMaterial.onBeforeCompile = function (shader) {
      // Add highlight color attribute to vertex shader
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        attribute vec3 highlightColor;
        varying vec3 vHighlightColor;`
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vHighlightColor = highlightColor;`
      );

      // Apply highlight color in fragment shader
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vHighlightColor;`
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= vHighlightColor;`
      );
    };

    model.material = faceMaterial;
    model.highlightColors = highlightColors;

    // Add face highlighting methods
    model.highlightFaceAtIndex = function (faceIndex) {
      // Reset all highlights
      for (let i = 0; i < this.highlightColors.length; i += 3) {
        this.highlightColors[i] = 1.0;     // R
        this.highlightColors[i + 1] = 1.0; // G
        this.highlightColors[i + 2] = 1.0; // B
      }

      // Highlight the specific face in green
      if (faceIndex >= 0) {
        const colorAttr = this.geometry.attributes.color;
        for (let i = 0; i < colorAttr.count; i++) {
          const storedFaceIndex = colorAttr.getX(i);
          if (storedFaceIndex === faceIndex) {
            this.highlightColors[i * 3] = 0.0;     // R
            this.highlightColors[i * 3 + 1] = 1.0; // G (green)
            this.highlightColors[i * 3 + 2] = 0.0; // B
          }
        }
      }

      this.geometry.setAttribute('highlightColor', new THREE.Float32BufferAttribute(this.highlightColors, 3));
      this.geometry.attributes.highlightColor.needsUpdate = true;
    }.bind(model);

    model.clearHighlights = function () {
      this.highlightFaceAtIndex(-1);
    }.bind(model);

    this.mainObject.add(model);

    // Expand fog distance
    this.boundingBox = new THREE.Box3().setFromObject(this.mainObject);
    this.fogDist = Math.max(this.fogDist, this.boundingBox.min.distanceTo(this.boundingBox.max) * 1.5);
    this.environment.scene.fog = new THREE.Fog(this.environment.backgroundColor, this.fogDist, this.fogDist + 400);

    this.environment.scene.add(this.mainObject);
    this.environment.viewDirty = true;
    console.log("✓ STL Mesh Rendering Complete!");
    console.log(`  Ready for face-based selection (${numDetectedFaces} faces available for engraving)`);
  }

  /** Save the current shape to .stl */
  this.saveShapeSTEP = () => {
    // Ask the worker thread for a STEP file of the current space
    cascadeStudioWorker.postMessage({ "type": "saveShapeSTEP" });

    // Receive the STEP file content from the Worker Thread
    messageHandlers["saveShapeSTEP"] = async (stepContent) => {
      if (window.showSaveFilePicker) {
        const fileHandle = await getNewFileHandle("STEP files", "text/plain", "step");
        writeFile(fileHandle, stepContent).then(() => {
          console.log("Saved STEP to " + fileHandle.name);
        });
      } else {
        await downloadFile(stepContent, "Untitled", "model/step", "step")
      }
    };
  }

  /**  Save the current shape to an ASCII .stl */
  this.saveShapeSTL = async () => {
    this.stlExporter = new THREE.STLExporter();
    let result = this.stlExporter.parse(this.mainObject);
    if (window.showSaveFilePicker) {
      const fileHandle = await getNewFileHandle("STL files", "text/plain", "stl");
      writeFile(fileHandle, result).then(() => {
        console.log("Saved STL to " + fileHandle.name);
      });
    } else {
      await downloadFile(result, "Untitled", "model/stl", "stl")
    }
  }

  /**  Save the current shape to .obj */
  this.saveShapeOBJ = async () => {
    this.objExporter = new THREE.OBJExporter();
    let result = this.objExporter.parse(this.mainObject);
    if (window.showSaveFilePicker) {
      const fileHandle = await getNewFileHandle("OBJ files", "text/plain", "obj");
      writeFile(fileHandle, result).then(() => {
        console.log("Saved OBJ to " + fileHandle.name);
      });
    } else {
      await downloadFile(result, "Untitled", "model/obj", "obj")
    }
  }

  /** Set up the the Mouse Move Callback */
  this.mouse = { x: 0, y: 0 };
  this.selectedObj = null;
  this.selectedIndex = -1;
  this.engravingMode = false;
  this.engravingSelectedFaceIndex = -1;
  this.engravingFaceOverlay = null;
  this.engravingImageOverlay = null;
  this.engravingImageData = null;
  this.engravingFaceData = null;
  this.engravingTransformGizmo = null;
  this.engravingGizmoMode = 'translate';

  this.goldenContainer.getElement().get(0).addEventListener('mousemove', (event) => {
    this.mouse.x = (event.offsetX / this.goldenContainer.width) * 2 - 1;
    this.mouse.y = - (event.offsetY / this.goldenContainer.height) * 2 + 1;
  }, false);

  // Add click handler for selection
  this.goldenContainer.getElement().get(0).addEventListener('click', (event) => {
    // Handle engraving mode
    if (this.engravingMode) {
      // Perform raycasting at click position to detect face
      this.raycaster.setFromCamera(this.mouse, this.environment.camera);
      let intersects = this.raycaster.intersectObjects(this.mainObject.children);

      console.log("Click detected in engraving mode. Intersects:", intersects.length);

      if (intersects.length > 0) {
        let clickedObj = intersects[0].object;
        console.log("Clicked object type:", clickedObj.type);

        if (clickedObj.type !== "LineSegments") {
          // Get face index
          let hasColorAttr = clickedObj.geometry.attributes.color !== undefined;
          let colorAttr = hasColorAttr ? clickedObj.geometry.attributes.color : null;
          let faceIndex = hasColorAttr ?
            clickedObj.geometry.attributes.color.getX(intersects[0].face.a) :
            intersects[0].faceIndex;

          console.log("Face index:", faceIndex, "hasColorAttr:", hasColorAttr);

          if (faceIndex !== undefined && faceIndex !== null) {
            // Store the engraving face selection and data
            this.engravingSelectedFaceIndex = faceIndex;
            this.engravingFaceData = {
              object: clickedObj,
              faceIndex: faceIndex,
              intersection: intersects[0],
              vertices: [],
              center: new THREE.Vector3(),
              normal: intersects[0].face.normal.clone(),
              bounds: { min: new THREE.Vector3(Infinity, Infinity, Infinity), max: new THREE.Vector3(-Infinity, -Infinity, -Infinity) }
            };

            // Collect face vertices and calculate bounds
            const geometry = clickedObj.geometry;
            const positions = geometry.attributes.position;

            if (hasColorAttr && colorAttr) {
              // STEP file: collect all triangles that belong to this face
              const indices = geometry.index ? geometry.index.array : null;
              const numTriangles = indices ? indices.length / 3 : positions.count / 3;

              for (let i = 0; i < numTriangles; i++) {
                const idx = indices ? i * 3 : i * 3;
                const a = indices ? indices[idx] : idx;
                const b = indices ? indices[idx + 1] : idx + 1;
                const c = indices ? indices[idx + 2] : idx + 2;

                // Check if this triangle belongs to the selected face
                const faceIdxA = colorAttr.getX(a);

                if (faceIdxA === faceIndex) {
                  // Add this triangle to the face data
                  const v1 = new THREE.Vector3().fromBufferAttribute(positions, a);
                  const v2 = new THREE.Vector3().fromBufferAttribute(positions, b);
                  const v3 = new THREE.Vector3().fromBufferAttribute(positions, c);

                  this.engravingFaceData.vertices.push(v1, v2, v3);

                  // Update bounds
                  this.engravingFaceData.bounds.min.min(v1).min(v2).min(v3);
                  this.engravingFaceData.bounds.max.max(v1).max(v2).max(v3);
                }
              }
            } else {
              // STL file: just use the single clicked triangle
              const face = intersects[0].face;
              const v1 = new THREE.Vector3().fromBufferAttribute(positions, face.a);
              const v2 = new THREE.Vector3().fromBufferAttribute(positions, face.b);
              const v3 = new THREE.Vector3().fromBufferAttribute(positions, face.c);

              this.engravingFaceData.vertices.push(v1, v2, v3);

              // Update bounds
              this.engravingFaceData.bounds.min.min(v1).min(v2).min(v3);
              this.engravingFaceData.bounds.max.max(v1).max(v2).max(v3);
            }

            // Calculate face center
            this.engravingFaceData.center.copy(this.engravingFaceData.bounds.min).add(this.engravingFaceData.bounds.max).multiplyScalar(0.5);

            console.log("Selected Face " + this.engravingSelectedFaceIndex + " for engraving.");

            // Remove previous overlay if it exists
            if (this.engravingFaceOverlay) {
              this.mainObject.remove(this.engravingFaceOverlay);
              this.engravingFaceOverlay = null;
            }

            // Create visual overlay for the selected face
            // For STEP files with color attribute, collect ALL triangles with the same face index
            const overlayGeometry = clickedObj.geometry;
            const overlayPositions = overlayGeometry.attributes.position;
            const overlayColorAttr = overlayGeometry.attributes.color;

            let overlayVertices = [];

            if (hasColorAttr && overlayColorAttr) {
              // STEP file: collect all triangles that belong to this face
              const indices = overlayGeometry.index ? overlayGeometry.index.array : null;
              const numTriangles = indices ? indices.length / 3 : overlayPositions.count / 3;

              for (let i = 0; i < numTriangles; i++) {
                const idx = indices ? i * 3 : i * 3;
                const a = indices ? indices[idx] : idx;
                const b = indices ? indices[idx + 1] : idx + 1;
                const c = indices ? indices[idx + 2] : idx + 2;

                // Check if this triangle belongs to the selected face
                const faceIdxA = overlayColorAttr.getX(a);

                if (faceIdxA === faceIndex) {
                  // Add this triangle to the overlay
                  const v1 = new THREE.Vector3().fromBufferAttribute(overlayPositions, a);
                  const v2 = new THREE.Vector3().fromBufferAttribute(overlayPositions, b);
                  const v3 = new THREE.Vector3().fromBufferAttribute(overlayPositions, c);

                  overlayVertices.push(v1.x, v1.y, v1.z);
                  overlayVertices.push(v2.x, v2.y, v2.z);
                  overlayVertices.push(v3.x, v3.y, v3.z);
                }
              }
            } else {
              // STL file: just highlight the single clicked triangle
              const face = intersects[0].face;
              const v1 = new THREE.Vector3().fromBufferAttribute(overlayPositions, face.a);
              const v2 = new THREE.Vector3().fromBufferAttribute(overlayPositions, face.b);
              const v3 = new THREE.Vector3().fromBufferAttribute(overlayPositions, face.c);

              overlayVertices.push(v1.x, v1.y, v1.z);
              overlayVertices.push(v2.x, v2.y, v2.z);
              overlayVertices.push(v3.x, v3.y, v3.z);
            }

            if (overlayVertices.length > 0) {
              // Create overlay geometry from collected vertices
              const overlayGeometry = new THREE.BufferGeometry();
              overlayGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(overlayVertices), 3));
              overlayGeometry.computeVertexNormals();

              // Create semi-transparent blue material for the overlay
              const overlayMaterial = new THREE.MeshBasicMaterial({
                color: 0x4488ff,
                transparent: true,
                opacity: 0.5,
                side: THREE.DoubleSide,
                depthTest: true,
                depthWrite: false
              });

              this.engravingFaceOverlay = new THREE.Mesh(overlayGeometry, overlayMaterial);
              this.engravingFaceOverlay.name = "Engraving Face Selection";

              // Offset slightly along the average normal to prevent z-fighting
              const avgNormal = new THREE.Vector3();
              if (intersects[0].face) {
                avgNormal.copy(intersects[0].face.normal);
              }
              this.engravingFaceOverlay.position.copy(avgNormal.multiplyScalar(0.01));

              this.mainObject.add(this.engravingFaceOverlay);
            }

            // Also highlight using the existing method for STEP files
            if (clickedObj.highlightFaceAtIndex && clickedObj.highlightColors) {
              const colorAttr = clickedObj.geometry.attributes.color;
              if (colorAttr) {
                for (let i = 0; i < colorAttr.count; i++) {
                  const storedFaceIndex = colorAttr.getX(i);
                  if (storedFaceIndex === this.engravingSelectedFaceIndex) {
                    clickedObj.highlightColors[i * 3] = 0.3;     // R
                    clickedObj.highlightColors[i * 3 + 1] = 0.5; // G
                    clickedObj.highlightColors[i * 3 + 2] = 1.0; // B (blue)
                  }
                }
                clickedObj.geometry.setAttribute('highlightColor', new THREE.Float32BufferAttribute(clickedObj.highlightColors, 3));
                clickedObj.geometry.attributes.highlightColor.needsUpdate = true;
              }
            }
            this.environment.viewDirty = true;

            // Disable engraving mode after selection
            this.engravingMode = false;
            document.getElementById('engravingButton').classList.remove('active');

            // Hide instructions and restore cursor
            const instructions = document.getElementById('engravingInstructions');
            if (instructions) instructions.classList.remove('visible');
            const viewport = this.goldenContainer.getElement().get(0);
            viewport.classList.remove('engraving-cursor');

            // Show the engraving indicator
            const indicator = document.getElementById('engravingIndicator');
            const infoElement = document.getElementById('engravingInfo');
            if (indicator && infoElement) {
              infoElement.textContent = 'Face Index: ' + this.engravingSelectedFaceIndex;
              indicator.classList.add('visible');
            }

            console.log("Face selected. You can now proceed with image engraving on this face.");

            // Open the engraving dialog
            openEngravingDialog();
          } else {
            console.log("Face index is invalid:", faceIndex);
          }
        } else {
          console.log("Please select a face, not an edge.");
        }
      } else {
        console.log("No face detected. Please click on a planar face.");
      }
    } else {
      // Normal selection mode
      if (this.highlightedObj && this.highlightedIndex >= 0) {
        // Store the selection
        this.selectedObj = this.highlightedObj;
        this.selectedIndex = this.highlightedIndex;
        console.log("Selected " + (this.selectedObj.type === "LineSegments" ? "Edge" : "Face") + " Index: " + this.selectedIndex);
      }
    }
  }, false);

  this.animate = function animatethis() {
    // Don't continue this callback if the View has been destroyed.
    if (!this.active) { return; }

    requestAnimationFrame(() => this.animate());

    // Lightly Highlight the faces of the object and the current face/edge index
    // This wild complexity is largely to handle the fact that all the faces and lines
    // are being drawn in a single drawcall.  This is also on the docket for refactoring.
    if (this.mainObject) {
      this.raycaster.setFromCamera(this.mouse, this.environment.camera);
      let intersects = this.raycaster.intersectObjects(this.mainObject.children);
      if (this.environment.controls.state < 0 && intersects.length > 0) {
        let isLine = intersects[0].object.type === "LineSegments";
        // Check if color attribute exists (won't exist for STL meshes)
        let hasColorAttr = intersects[0].object.geometry.attributes.color !== undefined;
        // For faces: use color attribute if available (STEP files), otherwise use face index (STL files)
        let newIndex = isLine ? intersects[0].object.getEdgeMetadataAtLineIndex(intersects[0].index).localEdgeIndex :
          (hasColorAttr ? intersects[0].object.geometry.attributes.color.getX(intersects[0].face.a) : intersects[0].faceIndex);

        if (this.highlightedObj != intersects[0].object || this.highlightedIndex !== newIndex) {
          // Clear previous hover highlight (but keep selection)
          if (this.highlightedObj && this.highlightedObj !== this.selectedObj) {
            if (this.highlightedObj.clearHighlights) { this.highlightedObj.clearHighlights(); }
          }

          this.highlightedObj = intersects[0].object;
          this.highlightedIndex = newIndex;

          // Apply hover highlight
          if (isLine) {
            this.highlightedObj.highlightEdgeAtLineIndex(intersects[0].index);
          } else if (this.highlightedObj.highlightFaceAtIndex) {
            this.highlightedObj.highlightFaceAtIndex(newIndex);
          }

          // Re-apply selection highlight if it's the selected object
          if (this.selectedObj === this.highlightedObj && this.selectedIndex >= 0) {
            if (isLine) {
              // Find the line index for the selected edge
              let lineIndex = this.selectedObj.globalEdgeIndices.indexOf(this.selectedIndex);
              if (lineIndex >= 0) this.selectedObj.highlightEdgeAtLineIndex(lineIndex);
            } else if (this.selectedObj.highlightFaceAtIndex) {
              this.selectedObj.highlightFaceAtIndex(this.selectedIndex);
            }
          }

          this.environment.viewDirty = true;
        }

        let indexHelper = (isLine ? "Edge" : "Face") + " Index: " + this.highlightedIndex;
        this.goldenContainer.getElement().get(0).title = indexHelper;
      } else {
        // Mouse not over object - clear hover but keep selection
        if (this.highlightedObj && this.highlightedObj !== this.selectedObj) {
          if (this.highlightedObj.clearHighlights) { this.highlightedObj.clearHighlights(); }
          this.environment.viewDirty = true;
        }

        // Keep selection visible
        if (this.selectedObj && this.selectedIndex >= 0) {
          if (this.selectedObj.type === "LineSegments") {
            let lineIndex = this.selectedObj.globalEdgeIndices.indexOf(this.selectedIndex);
            if (lineIndex >= 0) this.selectedObj.highlightEdgeAtLineIndex(lineIndex);
          } else if (this.selectedObj.highlightFaceAtIndex) {
            this.selectedObj.highlightFaceAtIndex(this.selectedIndex);
          }
        }

        this.highlightedObj = null;
        this.highlightedIndex = -1;
        this.goldenContainer.getElement().get(0).title = "";
      }
    }

    // Check for engraving overlay hover
    if (this.engravingImageOverlay && !this.isDraggingEngraving) {
      this.raycaster.setFromCamera(this.mouse, this.environment.camera);
      const overlayIntersects = this.raycaster.intersectObject(this.engravingImageOverlay);
      const viewport = this.goldenContainer.getElement().get(0);

      if (overlayIntersects.length > 0) {
        viewport.style.cursor = 'grab';
      } else if (viewport.style.cursor === 'grab') {
        viewport.style.cursor = 'default';
      }
    }

    if (this.handles && this.handles.length > 0) {
      for (let i = 0; i < this.handles.length; i++) {
        this.environment.viewDirty = this.handles[i].dragging || this.environment.viewDirty;
      }
    }

    // Only render the Three.js Viewport if the View is Dirty
    // This saves on rendering time/cost now, but may 
    // create headaches in the future.
    if (this.environment.viewDirty) {
      this.environment.renderer.render(this.environment.scene, this.environment.camera);
      this.environment.viewDirty = false;
    }
  };

  // Patch in the Handle Gizmo Code
  initializeHandleGizmos(this);

  this.animate();
  // Initialize the view in-case we're lazy rendering...
  this.environment.renderer.render(this.environment.scene, this.environment.camera);
}

/** Update the engraving image overlay on the selected face */
CascadeEnvironment.prototype.updateEngravingImageOverlay = function (scale, posX, posY, rotation, invert) {
  if (!this.engravingImageData || this.engravingSelectedFaceIndex === -1 || !this.mainObject || !this.engravingFaceData) {
    console.log("updateEngravingImageOverlay: Missing data", {
      imageData: !!this.engravingImageData,
      faceIndex: this.engravingSelectedFaceIndex,
      mainObject: !!this.mainObject,
      faceData: !!this.engravingFaceData
    });
    return;
  }

  // Remove previous image overlay
  if (this.engravingImageOverlay) {
    this.mainObject.remove(this.engravingImageOverlay);
    this.engravingImageOverlay = null;
  }

  // Create texture from image data
  const texture = new THREE.TextureLoader().load(this.engravingImageData);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;

  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide
  });

  // Get face bounds and center
  const faceBounds = this.engravingFaceData.bounds;
  const faceCenter = this.engravingFaceData.center.clone();
  const faceNormal = this.engravingFaceData.normal.clone().normalize();

  // Calculate tangent and bitangent based on face orientation
  // Use a robust method that handles all face orientations
  let faceTangent = new THREE.Vector3();
  let faceBitangent = new THREE.Vector3();

  // Choose initial direction perpendicular to normal
  if (Math.abs(faceNormal.x) < 0.9) {
    faceTangent.set(1, 0, 0);
  } else {
    faceTangent.set(0, 1, 0);
  }

  // Calculate bitangent as cross product of normal and initial tangent
  faceBitangent.crossVectors(faceNormal, faceTangent).normalize();

  // Recalculate tangent to ensure orthogonality
  faceTangent.crossVectors(faceBitangent, faceNormal).normalize();

  // Calculate actual face dimensions from vertices
  let minT = Infinity, maxT = -Infinity;
  let minB = Infinity, maxB = -Infinity;

  if (this.engravingFaceData.vertices && this.engravingFaceData.vertices.length > 0) {
    for (let vertex of this.engravingFaceData.vertices) {
      const relPos = vertex.clone().sub(faceCenter);
      minT = Math.min(minT, relPos.dot(faceTangent));
      maxT = Math.max(maxT, relPos.dot(faceTangent));
      minB = Math.min(minB, relPos.dot(faceBitangent));
      maxB = Math.max(maxB, relPos.dot(faceBitangent));
    }
  }

  const tangentWidth = Math.max(maxT - minT, 0.1);
  const bitangentHeight = Math.max(maxB - minB, 0.1);

  // Scale both dimensions uniformly by the scale factor
  const overlayWidth = tangentWidth * scale;
  const overlayHeight = bitangentHeight * scale;

  // Create plane geometry with correct aspect ratio
  const geometry = new THREE.PlaneGeometry(overlayWidth, overlayHeight);

  this.engravingImageOverlay = new THREE.Mesh(geometry, material);
  this.engravingImageOverlay.name = "Engraving Image Overlay";

  // Calculate overlay position with offset
  const offsetX = (posX / 100) * tangentWidth;
  const offsetY = (posY / 100) * bitangentHeight;

  const overlayPosition = faceCenter.clone();
  overlayPosition.add(faceTangent.clone().multiplyScalar(offsetX));
  overlayPosition.add(faceBitangent.clone().multiplyScalar(offsetY));

  this.engravingImageOverlay.position.copy(overlayPosition);

  // Orient the overlay to align with the face
  // The plane's default normal is (0, 0, 1), we need to rotate it to match faceNormal
  // The plane's default up is (0, 1, 0), we want it to align with faceBitangent

  // Create a matrix to orient the plane correctly
  const right = faceTangent.clone();
  const up = faceBitangent.clone();
  const normal = faceNormal.clone();

  const matrix = new THREE.Matrix4();
  matrix.makeBasis(right, up, normal);
  this.engravingImageOverlay.setRotationFromMatrix(matrix);

  // Apply rotation around the face normal
  this.engravingImageOverlay.rotateOnWorldAxis(faceNormal, (rotation * Math.PI) / 180);

  // Store base quaternion before any additional transformations
  const baseQuaternion = this.engravingImageOverlay.quaternion.clone();

  // Add slight offset to prevent z-fighting
  this.engravingImageOverlay.position.add(faceNormal.clone().multiplyScalar(0.01));

  // Store current transform for dragging
  this.engravingImageOverlay.userData = {
    basePosition: faceCenter.clone(),
    baseQuaternion: baseQuaternion,
    faceNormal: faceNormal.clone(),
    tangent: faceTangent.clone(),
    bitangent: faceBitangent.clone(),
    tangentWidth: tangentWidth,
    bitangentHeight: bitangentHeight,
    scale: scale,
    posX: posX,
    posY: posY,
    rotation: rotation
  };

  this.mainObject.add(this.engravingImageOverlay);
  console.log("Engraving overlay created:", {
    position: this.engravingImageOverlay.position,
    scale: scale,
    tangentWidth: tangentWidth,
    bitangentHeight: bitangentHeight,
    overlaySize: { width: overlayWidth, height: overlayHeight }
  });
  this.environment.viewDirty = true;

  // Setup transform gizmo for interactive positioning
  this.setupEngravingTransformGizmo();

  // Create initial extrusion preview
  const depthInput = document.getElementById('depthValue');
  if (depthInput) {
    this.updateEngravingExtrusion(parseFloat(depthInput.value) || 2);
  }
};

/** Update the engraving extrusion solid preview */
CascadeEnvironment.prototype.updateEngravingExtrusion = function (depth) {
  if (!this.engravingImageOverlay || !this.engravingImageData || !this.engravingFaceData || !this.engravingPixelData) {
    return;
  }

  const userData = this.engravingImageOverlay.userData;
  if (!userData) return;

  // Remove previous extrusion mesh if exists
  if (this.engravingExtrusionMesh) {
    this.mainObject.remove(this.engravingExtrusionMesh);
    this.engravingExtrusionMesh = null;
  }

  // Get dimension info
  const overlayWidth = userData.tangentWidth * userData.scale;
  const overlayHeight = userData.bitangentHeight * userData.scale;
  const invert = document.getElementById('invertImage') ? document.getElementById('invertImage').checked : false;

  console.log('Creating heightmap preview:', overlayWidth, 'x', overlayHeight, 'depth:', depth);

  // Generate heightmap geometry (limit resolution for main thread performance)
  const geometry = this.createHeightmapGeometry(
    overlayWidth,
    overlayHeight,
    depth,
    this.engravingPixelData,
    this.engravingImageWidth,
    this.engravingImageHeight,
    invert
  );

  // Create material - semi-transparent red to show what will be cut
  const texture = new THREE.TextureLoader().load(this.engravingImageData);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    color: 0xff6666,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide
  });

  this.engravingExtrusionMesh = new THREE.Mesh(geometry, material);

  // Copy position and rotation from the image overlay
  this.engravingExtrusionMesh.position.copy(this.engravingImageOverlay.position);
  this.engravingExtrusionMesh.quaternion.copy(this.engravingImageOverlay.quaternion);
  this.engravingExtrusionMesh.scale.copy(this.engravingImageOverlay.scale);

  // The heightmap geometry has z=0 at base (on surface) and extends to +depth (outward for preview logic in createHeightmapGeometry??)
  // Wait, in createHeightmapGeometry I saw it does z = depth * (1 - heightValue)
  // Which means it extends UP from the base.
  // But we want it to extend INTO the object (negative normal).
  // The logic in createHeightmapGeometry creates positive Z values. 
  // We need to either rotate the mesh 180 or handle the direction here.
  // The image overlay is aligned with the face normal.
  // If we simply attach this mesh, +Z matches face Normal (outward).
  // So the "preview" will stick OUT of the object.
  // To make it look like a cut, we want it to stick IN.
  // We can scale.z by -1? Or rotate 180 around X or Y?
  // Let's try scaling.z = -1.

  // However, createHeightmapGeometry creates a "volume" between z=0 and z=depth.
  // If we scale z by -1, z will go from 0 to -depth.
  // That places it inside the object, relative to the surface.
  // That seems correct for a "cut" preview.

  this.engravingExtrusionMesh.scale.z *= -1;

  // Offset slightly to prevent z-fighting at the surface
  const normal = userData.faceNormal.clone();
  // Since we flipped Z, the "base" is still at 0.
  // We want the base at 0 + epsilon * normal.
  this.engravingExtrusionMesh.position.add(normal.multiplyScalar(0.02));

  // Store depth for later use
  this.engravingExtrusionMesh.userData = {
    baseDepth: depth,
    depth: depth,
    faceNormal: userData.faceNormal.clone()
  };

  this.mainObject.add(this.engravingExtrusionMesh);

  // Attach gizmo to the extrusion mesh instead of the flat overlay
  if (this.engravingTransformGizmo) {
    this.engravingTransformGizmo.attach(this.engravingExtrusionMesh);
  }

  // Hide the flat image overlay since we now show the 3D extrusion
  this.engravingImageOverlay.visible = false;

  this.environment.viewDirty = true;
  console.log('Heightmap preview created via createHeightmapGeometry');
};

/** Create a heightmap-displaced geometry from image pixel data */
CascadeEnvironment.prototype.createHeightmapGeometry = function (width, height, depth, pixelData, imgWidth, imgHeight, invert) {
  // Create a plane geometry with sufficient subdivisions
  const segmentsX = Math.min(imgWidth, 100);  // Limit for performance
  const segmentsY = Math.min(imgHeight, 100);

  // Create heightmap from pixel data (grayscale)
  const cols = segmentsX + 1;
  const rows = segmentsY + 1;
  const heightmap = new Float32Array(rows * cols);

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      // Map grid position to image position
      const imgX = Math.floor((i / segmentsX) * (imgWidth - 1));
      const imgY = Math.floor((j / segmentsY) * (imgHeight - 1));
      const pixelIndex = (imgY * imgWidth + imgX) * 4;

      // Get grayscale value (luminance)
      const r = pixelData[pixelIndex];
      const g = pixelData[pixelIndex + 1];
      const b = pixelData[pixelIndex + 2];
      const a = pixelData[pixelIndex + 3] / 255; // Alpha

      // Calculate luminance
      let gray = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

      // Apply alpha (transparent areas should be "high" - not cut)
      gray = gray * a + (1 - a);

      // Invert if needed (dark areas become deep)
      if (invert) {
        gray = 1 - gray;
      }

      const idx = j * cols + i;
      heightmap[idx] = gray;
    }
  }

  // Create extruded geometry - bottom surface is flat (at object surface), top surface is displaced
  // Dark areas should cut DEEPER into the object, which means extending in -Z (into the object)
  const extrudedPositions = [];
  const extrudedIndices = [];
  const extrudedUVs = [];

  // Create top surface vertices (flat at z=0, sits on the object surface)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = (i / segmentsX - 0.5) * width;
      const y = (j / segmentsY - 0.5) * height;
      const z = 0;

      extrudedPositions.push(x, y, z);
      extrudedUVs.push(i / segmentsX, 1 - j / segmentsY);
    }
  }

  // Create bottom surface vertices (displaced by heightmap INTO the object, +Z direction for preview)
  // Note: We use +Z here so that scaling Z makes the preview grow in the intuitive direction
  // The actual CAD operation will handle the correct direction based on face normal
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = (i / segmentsX - 0.5) * width;
      const y = (j / segmentsY - 0.5) * height;
      const heightValue = heightmap[j * cols + i];
      // Dark areas (heightValue close to 0 when not inverted) should cut DEEPER
      // Light areas (heightValue close to 1) should barely cut
      const z = depth * (1 - heightValue); // Positive Z for intuitive scaling

      extrudedPositions.push(x, y, z);
      extrudedUVs.push(i / segmentsX, 1 - j / segmentsY);
    }
  }

  const topOffset = 0;
  const bottomOffset = rows * cols;

  // Create top surface triangles (the heightmap surface)
  for (let j = 0; j < segmentsY; j++) {
    for (let i = 0; i < segmentsX; i++) {
      const a = topOffset + j * cols + i;
      const b = topOffset + j * cols + i + 1;
      const c = topOffset + (j + 1) * cols + i;
      const d = topOffset + (j + 1) * cols + i + 1;

      extrudedIndices.push(a, b, c);
      extrudedIndices.push(b, d, c);
    }
  }

  // Create bottom surface triangles (flat base, reversed winding)
  for (let j = 0; j < segmentsY; j++) {
    for (let i = 0; i < segmentsX; i++) {
      const a = bottomOffset + j * cols + i;
      const b = bottomOffset + j * cols + i + 1;
      const c = bottomOffset + (j + 1) * cols + i;
      const d = bottomOffset + (j + 1) * cols + i + 1;

      extrudedIndices.push(a, c, b);
      extrudedIndices.push(b, c, d);
    }
  }

  // Create side walls connecting top (heightmap) and bottom (flat) surfaces
  // Left edge (i = 0)
  for (let j = 0; j < segmentsY; j++) {
    const tl = topOffset + j * cols;
    const bl = bottomOffset + j * cols;
    const tr = topOffset + (j + 1) * cols;
    const br = bottomOffset + (j + 1) * cols;
    extrudedIndices.push(tl, tr, bl);
    extrudedIndices.push(tr, br, bl);
  }

  // Right edge (i = segmentsX)
  for (let j = 0; j < segmentsY; j++) {
    const tl = topOffset + j * cols + segmentsX;
    const bl = bottomOffset + j * cols + segmentsX;
    const tr = topOffset + (j + 1) * cols + segmentsX;
    const br = bottomOffset + (j + 1) * cols + segmentsX;
    extrudedIndices.push(tl, bl, tr);
    extrudedIndices.push(tr, bl, br);
  }

  // Top edge (j = 0)
  for (let i = 0; i < segmentsX; i++) {
    const tl = topOffset + i;
    const bl = bottomOffset + i;
    const tr = topOffset + i + 1;
    const br = bottomOffset + i + 1;
    extrudedIndices.push(tl, bl, tr);
    extrudedIndices.push(tr, bl, br);
  }

  // Bottom edge (j = segmentsY)
  for (let i = 0; i < segmentsX; i++) {
    const tl = topOffset + segmentsY * cols + i;
    const bl = bottomOffset + segmentsY * cols + i;
    const tr = topOffset + segmentsY * cols + i + 1;
    const br = bottomOffset + segmentsY * cols + i + 1;
    extrudedIndices.push(tl, tr, bl);
    extrudedIndices.push(tr, br, bl);
  }

  // Create BufferGeometry
  const extrudedGeometry = new THREE.BufferGeometry();
  extrudedGeometry.setAttribute('position', new THREE.Float32BufferAttribute(extrudedPositions, 3));
  extrudedGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(extrudedUVs, 2));
  extrudedGeometry.setIndex(extrudedIndices);
  extrudedGeometry.computeVertexNormals();

  return extrudedGeometry;
};

/** Get extrusion data for the CAD worker to perform boolean cut */
CascadeEnvironment.prototype.getEngravingExtrusionData = function (depth) {
  console.log('=== getEngravingExtrusionData START ===');

  if (!this.engravingExtrusionMesh || !this.engravingFaceData || !this.engravingImageOverlay) {
    console.error('Missing engraving data:', {
      hasMesh: !!this.engravingExtrusionMesh,
      hasFaceData: !!this.engravingFaceData,
      hasOverlay: !!this.engravingImageOverlay
    });
    return null;
  }

  const userData = this.engravingImageOverlay.userData;
  const extrusionMesh = this.engravingExtrusionMesh;

  // Get the LOCAL transform of the extrusion mesh (relative to mainObject)
  // mainObject is rotated -90° around X to display OCC's Z-up as Three.js's Y-up
  // So the mesh's local coordinates ARE in OCC's coordinate system
  const position = extrusionMesh.position.clone();
  const quaternion = extrusionMesh.quaternion.clone();
  const scale = extrusionMesh.scale.clone();

  console.log('Mesh local position:', position);
  console.log('Mesh local quaternion:', quaternion);
  console.log('Mesh local scale:', scale);

  // Calculate dimensions
  const overlayWidth = userData.tangentWidth * userData.scale * scale.x;
  const overlayHeight = userData.bitangentHeight * userData.scale * scale.y;
  const baseDepth = extrusionMesh.userData.baseDepth || depth;
  const extrusionDepth = baseDepth * scale.z;

  console.log('Dimensions:', overlayWidth, 'x', overlayHeight, 'x', extrusionDepth);

  // Convert quaternion to axis-angle for OpenCascade
  const axis = new THREE.Vector3();
  const angle = 2 * Math.acos(Math.min(1, Math.max(-1, quaternion.w)));
  if (angle > 0.001) {
    const s = Math.sqrt(1 - quaternion.w * quaternion.w);
    axis.set(quaternion.x / s, quaternion.y / s, quaternion.z / s);
  } else {
    axis.set(0, 0, 1);
  }

  console.log('Rotation axis:', axis, 'angle:', angle * (180 / Math.PI), 'degrees');

  // Face normal in OCC coordinates (same as mesh local coords)
  const faceNormal = userData.faceNormal.clone();
  console.log('Face normal:', faceNormal);

  // Build extrusion data for the CAD worker
  const extrusionData = {
    // Box dimensions
    width: overlayWidth,
    height: overlayHeight,
    depth: extrusionDepth,

    // Position in OCC coordinates (mesh local position is already in OCC coords)
    position: { x: position.x, y: position.y, z: position.z },

    // Rotation as axis-angle
    rotation: {
      axis: { x: axis.x, y: axis.y, z: axis.z },
      angle: angle * (180 / Math.PI)
    },

    // Face normal for proper tool orientation
    faceNormal: { x: faceNormal.x, y: faceNormal.y, z: faceNormal.z }
  };

  console.log('Extrusion data prepared:', extrusionData);
  console.log('=== getEngravingExtrusionData END ===');
  return extrusionData;
};

/** Update engraving depth preview */
CascadeEnvironment.prototype.updateEngravingDepthPreview = function (result) {
  console.log('CascadeView: updateEngravingDepthPreview called with:', result);

  if (!result || !this.engravingFaceData) {
    console.log('CascadeView: Missing result or face data');
    return;
  }

  console.log('Updating depth preview with depth:', result.depth);
  console.log('Vertex displacements:', result.vertexDisplacements ? result.vertexDisplacements.length : 'none');

  // Hide the flat image overlay
  if (this.engravingImageOverlay) {
    this.engravingImageOverlay.visible = false;
    console.log('CascadeView: Image overlay hidden');
  }

  // Hide the face selection overlay
  if (this.engravingFaceOverlay) {
    this.engravingFaceOverlay.visible = false;
    console.log('CascadeView: Face overlay hidden');
  }

  // Remove previous depth preview mesh if it exists
  if (this.engravingDepthPreview) {
    this.mainObject.remove(this.engravingDepthPreview);
    this.engravingDepthPreview = null;
  }

  // Create displaced geometry from vertex displacements
  if (result.vertexDisplacements && result.vertexDisplacements.length > 0) {
    const vertices = result.subdividedVertices || this.engravingFaceData.vertices;
    const displacements = result.vertexDisplacements;

    console.log('CascadeView: Creating geometry with', vertices.length, 'vertices');

    // Create new geometry with displaced vertices
    const positions = [];
    for (let i = 0; i < vertices.length; i++) {
      const v = vertices[i];
      const d = displacements[i] || { x: 0, y: 0, z: 0 };
      positions.push(
        v.x + d.x,
        v.y + d.y,
        v.z + d.z
      );
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));

    // Add indices if triangles were provided
    if (result.triangles) {
      geometry.setIndex(result.triangles);
      console.log('CascadeView: Added', result.triangles.length / 3, 'triangles');
    }

    geometry.computeVertexNormals();

    // Create material that shows the engraving
    const material = new THREE.MeshStandardMaterial({
      color: 0xcccccc,
      metalness: 0.3,
      roughness: 0.7,
      side: THREE.DoubleSide
    });

    this.engravingDepthPreview = new THREE.Mesh(geometry, material);
    this.engravingDepthPreview.name = "Engraving Depth Preview";

    this.mainObject.add(this.engravingDepthPreview);
    console.log('CascadeView: Depth preview mesh created and added to scene');
  } else {
    console.log('CascadeView: No vertex displacements to display');
  }

  this.environment.viewDirty = true;
};

/** Apply the engraving (depth preview) to the actual model geometry */
CascadeEnvironment.prototype.applyEngravingToGeometry = function () {
  console.log('CascadeView: applyEngravingToGeometry START');

  if (!this.engravingDepthPreview || !this.engravingFaceData || !this.mainObject) {
    console.error('CascadeView: Missing engraving data for application');
    return false;
  }

  const faceIndexToReplace = this.engravingSelectedFaceIndex;
  console.log('Replacing face index:', faceIndexToReplace);

  // Find the model mesh in the main object group
  let modelMesh = null;
  this.mainObject.children.forEach(child => {
    if (child.name === "Model Faces" || child.name === "STL Model") {
      modelMesh = child;
    }
  });

  if (!modelMesh) {
    console.error('CascadeView: Could not find model mesh');
    return false;
  }

  const originalGeometry = modelMesh.geometry;
  const originalPositions = originalGeometry.attributes.position;
  const originalNormals = originalGeometry.attributes.normal;
  const originalColors = originalGeometry.attributes.color; // Using color for face index storage
  const originalIndices = originalGeometry.index ? originalGeometry.index.array : null;

  // 1. Collect all triangles from the original mesh EXCEPT the ones belonging to the selected face
  const newPositions = [];
  const newNormals = [];
  const newColors = []; // Storing face indices
  const newUVs = []; // Maintain attribute alignment

  // Helper to add vertex
  const addVertex = (idx, faceIdx, fromOriginal = true) => {
    if (fromOriginal) {
      newPositions.push(
        originalPositions.getX(idx),
        originalPositions.getY(idx),
        originalPositions.getZ(idx)
      );
      newNormals.push(
        originalNormals.getX(idx),
        originalNormals.getY(idx),
        originalNormals.getZ(idx)
      );
    } else {
      // From engraving (positions already retrieved)
      // See loop below
    }
    // Preserve face index info
    newColors.push(faceIdx, 0, 0);
    // Placeholder UVs to keep shader happy
    newUVs.push(0, 0);
  };

  let trianglesRemoved = 0;
  let trianglesKept = 0;

  const numTriangles = originalIndices ? originalIndices.length / 3 : originalPositions.count / 3;

  for (let i = 0; i < numTriangles; i++) {
    const idx0 = originalIndices ? originalIndices[i * 3] : i * 3;
    const idx1 = originalIndices ? originalIndices[i * 3 + 1] : i * 3 + 1;
    const idx2 = originalIndices ? originalIndices[i * 3 + 2] : i * 3 + 2;

    // Check face index of this triangle (using first vertex)
    let faceIdx = -1;
    if (originalColors) {
      faceIdx = originalColors.getX(idx0);
    }

    // Fuzzy float comparison for robustness
    if (Math.abs(faceIdx - faceIndexToReplace) < 0.5) {
      trianglesRemoved++;
      // Skip this triangle
    } else {
      trianglesKept++;
      addVertex(idx0, faceIdx, true);
      addVertex(idx1, faceIdx, true);
      addVertex(idx2, faceIdx, true);
    }
  }

  console.log(`Original mesh: kept ${trianglesKept} triangles, removed ${trianglesRemoved} triangles`);

  // 2. Add the new engraved mesh triangles
  const engravingGeometry = this.engravingDepthPreview.geometry;
  const engPositions = engravingGeometry.attributes.position;
  // We'll calculate normals later or copy if available
  const newFaceIndex = faceIndexToReplace;

  const engIndices = engravingGeometry.index ? engravingGeometry.index.array : null;
  const numEngTriangles = engIndices ? engIndices.length / 3 : engPositions.count / 3;

  for (let i = 0; i < numEngTriangles; i++) {
    const idx0 = engIndices ? engIndices[i * 3] : i * 3;
    const idx1 = engIndices ? engIndices[i * 3 + 1] : i * 3 + 1;
    const idx2 = engIndices ? engIndices[i * 3 + 2] : i * 3 + 2;

    // Add vertices
    [idx0, idx1, idx2].forEach(idx => {
      newPositions.push(
        engPositions.getX(idx),
        engPositions.getY(idx),
        engPositions.getZ(idx)
      );
      // Placeholder normal (will recompute)
      newNormals.push(0, 1, 0);
      newColors.push(newFaceIndex, 0, 0);
      newUVs.push(0, 0);
    });
  }

  console.log(`Added ${numEngTriangles} engraving triangles`);

  // 3. Create the merged geometry
  const mergedGeometry = new THREE.BufferGeometry();
  mergedGeometry.setAttribute('position', new THREE.Float32BufferAttribute(newPositions, 3));
  mergedGeometry.setAttribute('normal', new THREE.Float32BufferAttribute(newNormals, 3));
  mergedGeometry.setAttribute('color', new THREE.Float32BufferAttribute(newColors, 3));
  mergedGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(newUVs, 2));
  mergedGeometry.setAttribute('uv2', new THREE.Float32BufferAttribute(newUVs, 2));

  // Recompute normals for the whole mesh to ensure smooth transitions (or just correct ones)
  mergedGeometry.computeVertexNormals();
  mergedGeometry.computeBoundingSphere();
  mergedGeometry.computeBoundingBox();

  // Add highlight attributes needed for the shader
  const highlightColors = new Float32Array(newPositions.length / 3 * 3).fill(1.0);
  mergedGeometry.setAttribute('highlightColor', new THREE.Float32BufferAttribute(highlightColors, 3));

  // 4. Update the model mesh
  modelMesh.geometry.dispose();
  modelMesh.geometry = mergedGeometry;

  // Re-attach the simplified highlight methods
  modelMesh.highlightColors = highlightColors;
  // (Assuming highlightFaceAtIndex logic relies on attributes we just preserved)

  console.log('CascadeView: Geometry updated successfully');

  // 5. Cleanup
  this.clearEngravingOverlays();
  return true;
};


/** Clear engraving overlays */
CascadeEnvironment.prototype.clearEngravingOverlays = function () {
  if (this.engravingFaceOverlay) {
    this.mainObject.remove(this.engravingFaceOverlay);
    this.engravingFaceOverlay = null;
  }
  if (this.engravingImageOverlay) {
    this.mainObject.remove(this.engravingImageOverlay);
    this.engravingImageOverlay = null;
  }
  if (this.engravingDepthPreview) {
    this.mainObject.remove(this.engravingDepthPreview);
    this.engravingDepthPreview = null;
  }
  if (this.engravingExtrusionMesh) {
    this.mainObject.remove(this.engravingExtrusionMesh);
    this.engravingExtrusionMesh = null;
  }

  // Remove transform gizmo
  this.removeEngravingTransformGizmo();

  this.engravingSelectedFaceIndex = -1;
  this.engravingImageData = null;
  this.engravingFaceData = null;
  this.engravingPixelData = null;
  this.engravingImageWidth = 0;
  this.engravingImageHeight = 0;

  this.environment.viewDirty = true;
};

/** Setup transform gizmo for engraving overlay */
CascadeEnvironment.prototype.setupEngravingTransformGizmo = function () {
  if (!this.engravingImageOverlay) return;

  // Remove existing gizmo if any
  this.removeEngravingTransformGizmo();

  // Create TransformControls
  this.engravingTransformGizmo = new THREE.TransformControls(
    this.environment.camera,
    this.environment.renderer.domElement
  );

  // Configure the gizmo
  this.engravingTransformGizmo.setMode(this.engravingGizmoMode || 'translate');
  this.engravingTransformGizmo.setSpace('local');
  this.engravingTransformGizmo.setTranslationSnap(0.1);
  this.engravingTransformGizmo.setRotationSnap(THREE.MathUtils.degToRad(5));
  this.engravingTransformGizmo.setScaleSnap(0.05);

  // Attach to the engraving overlay
  this.engravingTransformGizmo.attach(this.engravingImageOverlay);

  // Add to scene
  this.environment.scene.add(this.engravingTransformGizmo);

  // Store reference to this for event handlers
  const self = this;

  // Handle dragging state to disable orbit controls
  this.engravingTransformGizmo.addEventListener('dragging-changed', function (event) {
    self.environment.controls.enabled = !event.value;
    self.environment.viewDirty = true;
  });

  // Sync UI controls when gizmo changes
  this.engravingTransformGizmo.addEventListener('change', function () {
    // Use extrusion mesh if available, otherwise use image overlay
    const targetMesh = self.engravingExtrusionMesh || self.engravingImageOverlay;
    if (!targetMesh) return;

    // Get userData from image overlay (it has the face data)
    const userData = self.engravingImageOverlay ? self.engravingImageOverlay.userData : null;
    if (!userData) return;

    const basePos = userData.basePosition;
    const currentPos = targetMesh.position.clone();

    // Calculate offset from base position
    const offset = currentPos.clone().sub(basePos);

    // Project offset onto tangent/bitangent to get 2D position
    const posX = (offset.dot(userData.tangent) / userData.tangentWidth) * 100;
    const posY = (offset.dot(userData.bitangent) / userData.bitangentHeight) * 100;

    // Update position inputs
    const posXInput = document.getElementById('posXValue');
    const posYInput = document.getElementById('posYValue');
    if (posXInput) posXInput.value = posX.toFixed(1);
    if (posYInput) posYInput.value = posY.toFixed(1);

    // Get rotation - use the target mesh's quaternion
    const rotationInput = document.getElementById('rotationValue');
    if (rotationInput) {
      const q = targetMesh.quaternion;
      const rotationDeg = 2 * Math.atan2(q.z, q.w) * (180 / Math.PI);
      const normalizedRotation = ((rotationDeg % 360) + 360) % 360;
      rotationInput.value = normalizedRotation.toFixed(0);
    }

    // Get scale (X/Y for size, Z for depth)
    const scaleInput = document.getElementById('scaleValue');
    if (scaleInput) {
      const avgScale = (targetMesh.scale.x + targetMesh.scale.y) / 2;
      scaleInput.value = (avgScale * 100).toFixed(0);
    }

    // Update depth from Z scale
    const depthInput = document.getElementById('depthValue');
    if (depthInput && self.engravingExtrusionMesh && self.engravingExtrusionMesh.userData.baseDepth) {
      // The Z scale is applied to the base depth
      const baseDepth = self.engravingExtrusionMesh.userData.baseDepth;
      const currentDepth = baseDepth * targetMesh.scale.z;
      depthInput.value = currentDepth.toFixed(1);
      // Update stored current depth
      self.engravingExtrusionMesh.userData.depth = currentDepth;
    }

    // Sync image overlay with extrusion mesh if both exist
    if (self.engravingExtrusionMesh && self.engravingImageOverlay) {
      self.engravingImageOverlay.position.copy(self.engravingExtrusionMesh.position);
      self.engravingImageOverlay.quaternion.copy(self.engravingExtrusionMesh.quaternion);
      self.engravingImageOverlay.scale.set(self.engravingExtrusionMesh.scale.x, self.engravingExtrusionMesh.scale.y, 1);
    }

    self.environment.viewDirty = true;
  });

  // Setup keyboard shortcuts for gizmo modes
  this.engravingGizmoKeyHandler = function (event) {
    if (!self.engravingTransformGizmo) return;

    switch (event.key.toLowerCase()) {
      case 't': // Translate mode
        self.engravingGizmoMode = 'translate';
        self.engravingTransformGizmo.setMode('translate');
        self.updateGizmoModeIndicator('translate');
        break;
      case 'r': // Rotate mode
        self.engravingGizmoMode = 'rotate';
        self.engravingTransformGizmo.setMode('rotate');
        self.updateGizmoModeIndicator('rotate');
        break;
      case 's': // Scale mode
        self.engravingGizmoMode = 'scale';
        self.engravingTransformGizmo.setMode('scale');
        self.updateGizmoModeIndicator('scale');
        break;
      case 'x': // Reset transform
        self.resetEngravingTransform();
        break;
    }
    self.environment.viewDirty = true;
  };

  window.addEventListener('keydown', this.engravingGizmoKeyHandler);

  // Show gizmo mode indicator
  this.updateGizmoModeIndicator(this.engravingGizmoMode || 'translate');

  console.log('Transform gizmo attached to engraving overlay');
  this.environment.viewDirty = true;
};

/** Update gizmo mode indicator in UI */
CascadeEnvironment.prototype.updateGizmoModeIndicator = function (mode) {
  let indicator = document.getElementById('gizmoModeIndicator');
  if (!indicator) {
    // Create indicator if it doesn't exist
    indicator = document.createElement('div');
    indicator.id = 'gizmoModeIndicator';
    indicator.style.cssText = `
      position: fixed;
      bottom: 20px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(0, 0, 0, 0.8);
      color: white;
      padding: 10px 20px;
      border-radius: 5px;
      font-family: Consolas, monospace;
      font-size: 14px;
      z-index: 1000;
      pointer-events: none;
    `;
    document.body.appendChild(indicator);
  }

  const modeIcons = {
    'translate': '⬌ Move',
    'rotate': '↻ Rotate',
    'scale': '⤢ Scale'
  };

  indicator.innerHTML = `
    <strong>Gizmo Mode:</strong> ${modeIcons[mode] || mode}<br>
    <span style="font-size: 11px; opacity: 0.7;">T: Move | R: Rotate | S: Scale | X: Reset</span>
  `;
  indicator.style.display = 'block';
};

/** Hide gizmo mode indicator */
CascadeEnvironment.prototype.hideGizmoModeIndicator = function () {
  const indicator = document.getElementById('gizmoModeIndicator');
  if (indicator) {
    indicator.style.display = 'none';
  }
};

/** Reset engraving transform to default position */
CascadeEnvironment.prototype.resetEngravingTransform = function () {
  if (!this.engravingImageOverlay) return;

  const userData = this.engravingImageOverlay.userData;
  if (!userData || !userData.basePosition) return;

  // Use extrusion mesh if available, otherwise use image overlay
  const targetMesh = this.engravingExtrusionMesh || this.engravingImageOverlay;
  if (!targetMesh) return;

  // Reset position to base position
  targetMesh.position.copy(userData.basePosition);

  // Reset rotation to the original face-aligned orientation
  if (userData.baseQuaternion) {
    targetMesh.quaternion.copy(userData.baseQuaternion);
  } else {
    // Fallback: reconstruct orientation from face data
    const right = userData.tangent.clone();
    const up = userData.bitangent.clone();
    const normal = userData.faceNormal.clone();
    const matrix = new THREE.Matrix4();
    matrix.makeBasis(right, up, normal);
    targetMesh.setRotationFromMatrix(matrix);
  }

  // Reset scale to 1
  targetMesh.scale.set(1, 1, 1);

  // Update UI inputs
  const posXInput = document.getElementById('posXValue');
  const posYInput = document.getElementById('posYValue');
  const rotationInput = document.getElementById('rotationValue');
  const scaleInput = document.getElementById('scaleValue');

  if (posXInput) posXInput.value = '0.0';
  if (posYInput) posYInput.value = '0.0';
  if (rotationInput) rotationInput.value = '0';
  if (scaleInput) scaleInput.value = '100';

  // Sync image overlay with extrusion mesh if both exist
  if (this.engravingExtrusionMesh && this.engravingImageOverlay) {
    this.engravingImageOverlay.position.copy(this.engravingExtrusionMesh.position);
    this.engravingImageOverlay.quaternion.copy(this.engravingExtrusionMesh.quaternion);
    this.engravingImageOverlay.scale.set(this.engravingExtrusionMesh.scale.x, this.engravingExtrusionMesh.scale.y, 1);
  }

  // Update depth slider to reflect reset (baseDepth * scale.z = baseDepth)
  const depthInput = document.getElementById('depthValue');
  if (depthInput && this.engravingExtrusionMesh && this.engravingExtrusionMesh.userData.baseDepth) {
    depthInput.value = this.engravingExtrusionMesh.userData.baseDepth.toFixed(1);
    this.engravingExtrusionMesh.userData.depth = this.engravingExtrusionMesh.userData.baseDepth;
  }

  // Update gizmo attachment if needed
  if (this.engravingTransformGizmo) {
    this.engravingTransformGizmo.attach(targetMesh);
  }

  this.environment.viewDirty = true;
  console.log('Engraving transform reset to default');
};

/** Remove transform gizmo */
CascadeEnvironment.prototype.removeEngravingTransformGizmo = function () {
  if (this.engravingTransformGizmo) {
    this.engravingTransformGizmo.detach();
    this.environment.scene.remove(this.engravingTransformGizmo);
    this.engravingTransformGizmo.dispose();
    this.engravingTransformGizmo = null;
  }

  // Remove keyboard handler
  if (this.engravingGizmoKeyHandler) {
    window.removeEventListener('keydown', this.engravingGizmoKeyHandler);
    this.engravingGizmoKeyHandler = null;
  }

  // Hide mode indicator
  this.hideGizmoModeIndicator();
};
