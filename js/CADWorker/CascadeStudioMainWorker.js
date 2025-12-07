// Define the persistent global variables
var oc = null, externalShapes = {}, sceneShapes = [],
  GUIState, fullShapeEdgeHashes = {}, fullShapeFaceHashes = {},
  currentShape;

// Capture Logs and Errors and forward them to the main thread
let realConsoleLog   = console.log;
let realConsoleError = console.error;
console.log = function (message) {
  //postMessage({ type: "log", payload: message });
  setTimeout(() => { postMessage({ type: "log", payload: message }); }, 0);
  realConsoleLog.apply(console, arguments);
};
console.error = function (err, url, line, colno, errorObj) {
  postMessage({ type: "resetWorking" });
  setTimeout(() => {
    err.message = "INTERNAL OPENCASCADE ERROR DURING GENERATE: " + err.message;
    throw err; 
  }, 0);
  
  realConsoleError.apply(console, arguments);
}; // This is actually accessed via worker.onerror in the main thread

// Import the set of scripts we'll need to perform all the CAD operations
importScripts(
  '../../node_modules/three/build/three.min.js',
  './CascadeStudioStandardLibrary.js',
  './CascadeStudioShapeToMesh.js',
  '../../node_modules/opencascade.js/dist/opencascade.wasm.js',
  '../../node_modules/opentype.js/dist/opentype.min.js',
  '../../node_modules/potpack/index.js');

// Preload the Various Fonts that are available via Text3D
var preloadedFonts = ['../../fonts/Roboto.ttf',
  '../../fonts/Papyrus.ttf', '../../fonts/Consolas.ttf'];
var fonts = {};
preloadedFonts.forEach((fontURL) => {
  opentype.load(fontURL, function (err, font) {
    if (err) { console.log(err); }
    let fontName = fontURL.split("./fonts/")[1].split(".ttf")[0];
    fonts[fontName] = font;
  });
});

// Load the full Open Cascade Web Assembly Module
var messageHandlers = {};
new opencascade({
  locateFile(path) {
    if (path.endsWith('.wasm')) {
      return "../../node_modules/opencascade.js/dist/opencascade.wasm.wasm";
    }
    return path;
  }
}).then((openCascade) => {
  // Register the "OpenCascade" WebAssembly Module under the shorthand "oc"
  oc = openCascade;

  // Ping Pong Messages Back and Forth based on their registration in messageHandlers
  onmessage = function (e) {
    let response = messageHandlers[e.data.type](e.data.payload);
    if (response) { postMessage({ "type": e.data.type, payload: response }); };
  }

  // Initial Evaluation after everything has been loaded...
  postMessage({ type: "startupCallback" });
});

/** This function evaluates `payload.code` (the contents of the Editor Window)
 *  and sets the GUI State. */
function Evaluate(payload) {
  opNumber = 0; // This keeps track of the progress of the evaluation
  GUIState = payload.GUIState;
  try {
    eval(payload.code);
  } catch (e) {
    setTimeout(() => {
      e.message = "Line " + currentLineNumber + ": "  + currentOp + "() encountered  " + e.message;
      throw e;
    }, 0);
  } finally {
    postMessage({ type: "resetWorking" });
    // Clean Cache; remove unused Objects
    for (let hash in argCache) {
      if (!usedHashes.hasOwnProperty(hash)) { delete argCache[hash]; } }
    usedHashes = {};
  }
}
messageHandlers["Evaluate"] = Evaluate;

/**This function accumulates all the shapes in `sceneShapes` into the `TopoDS_Compound` `currentShape`
 * and converts it to a mesh (and a set of edges) with `ShapeToMesh()`, and sends it off to be rendered. */
function combineAndRenderShapes(payload) {
  // Initialize currentShape as an empty Compound Solid
  currentShape     = new oc.TopoDS_Compound();
  let sceneBuilder = new oc.BRep_Builder();
  sceneBuilder.MakeCompound(currentShape);
  let fullShapeEdgeHashes = {}; let fullShapeFaceHashes = {};
  postMessage({ "type": "Progress", "payload": { "opNumber": opNumber++, "opType": "Combining Shapes" } });

  // If there are sceneShapes, iterate through them and add them to currentShape
  if (sceneShapes.length > 0) {
    for (let shapeInd = 0; shapeInd < sceneShapes.length; shapeInd++) {
      if (!sceneShapes[shapeInd] || !sceneShapes[shapeInd].IsNull || sceneShapes[shapeInd].IsNull()) {
        console.error("Null Shape detected in sceneShapes; skipping: " + JSON.stringify(sceneShapes[shapeInd]));
        continue;
      }
      if (!sceneShapes[shapeInd].ShapeType) {
        console.error("Non-Shape detected in sceneShapes; " +
          "are you sure it is a TopoDS_Shape and not something else that needs to be converted to one?");
        console.error(JSON.stringify(sceneShapes[shapeInd]));
        continue;
      }

      // Scan the edges and faces and add to the edge list
      Object.assign(fullShapeEdgeHashes, ForEachEdge(sceneShapes[shapeInd], (index, edge) => { }));
      ForEachFace(sceneShapes[shapeInd], (index, face) => {
        fullShapeFaceHashes[face.HashCode(100000000)] = index;
      });

      sceneBuilder.Add(currentShape, sceneShapes[shapeInd]);
    }

    // Use ShapeToMesh to output a set of triangulated faces and discretized edges to the 3D Viewport
    postMessage({ "type": "Progress", "payload": { "opNumber": opNumber++, "opType": "Triangulating Faces" } });
    let facesAndEdges = ShapeToMesh(currentShape,
      payload.maxDeviation||0.1, fullShapeEdgeHashes, fullShapeFaceHashes);
    sceneShapes = [];
    postMessage({ "type": "Progress", "payload": { "opNumber": opNumber, "opType": "" } }); // Finish the progress
    return [facesAndEdges, payload.sceneOptions];
  } else {
    console.error("There were no scene shapes returned!");
  }
  postMessage({ "type": "Progress", "payload": { "opNumber": opNumber, "opType": "" } });
}
messageHandlers["combineAndRenderShapes"] = combineAndRenderShapes;

/** Perform engraving boolean cut operation */
function performEngraving(payload) {
  console.log("Performing engraving with payload:", payload);
  
  try {
    postMessage({ "type": "Progress", "payload": { "opNumber": opNumber++, "opType": "Creating Engraving Tool" } });
    
    const width = payload.width;
    const height = payload.height;
    const depth = payload.depth;
    
    let engravingTool;
    
    // Check if we have heightmap data for detailed engraving
    if (payload.hasHeightmap && payload.pixelData && payload.imageWidth && payload.imageHeight) {
      console.log("Creating heightmap-based engraving tool");
      engravingTool = createHeightmapEngravingTool(payload);
    } else {
      console.log("Creating simple box engraving tool");
      // Create a simple box shape for the engraving tool
      engravingTool = new oc.BRepPrimAPI_MakeBox(width, height, depth).Shape();
      
      // Center the box
      let centerTransform = new oc.gp_Trsf();
      centerTransform.SetTranslation(new oc.gp_Vec(-width/2, -height/2, -depth/2));
      let centerLoc = new oc.TopLoc_Location(centerTransform);
      engravingTool = engravingTool.Moved(centerLoc);
    }
    
    // Apply rotation if specified
    if (payload.rotation && payload.rotation.angle !== 0) {
      let rotTransform = new oc.gp_Trsf();
      let axis = new oc.gp_Ax1(
        new oc.gp_Pnt(0, 0, 0),
        new oc.gp_Dir(payload.rotation.axis.x, payload.rotation.axis.y, payload.rotation.axis.z)
      );
      rotTransform.SetRotation(axis, payload.rotation.angle * Math.PI / 180);
      let rotLoc = new oc.TopLoc_Location(rotTransform);
      engravingTool = engravingTool.Moved(rotLoc);
    }
    
    // Apply translation to final position
    let transTransform = new oc.gp_Trsf();
    transTransform.SetTranslation(new oc.gp_Vec(
      payload.position.x,
      payload.position.y,
      payload.position.z
    ));
    let transLoc = new oc.TopLoc_Location(transTransform);
    engravingTool = engravingTool.Moved(transLoc);
    
    postMessage({ "type": "Progress", "payload": { "opNumber": opNumber++, "opType": "Performing Boolean Cut" } });
    
    // Perform the boolean cut on the current shape
    if (!currentShape || currentShape.IsNull()) {
      throw new Error("No shape loaded to engrave");
    }
    
    // Perform the difference operation
    let differenceCut = new oc.BRepAlgoAPI_Cut(currentShape, engravingTool);
    differenceCut.SetFuzzyValue(0.01);
    differenceCut.Build();
    
    if (!differenceCut.IsDone()) {
      throw new Error("Boolean cut operation failed");
    }
    
    let resultShape = differenceCut.Shape();
    
    // Clean up the result
    let fusor = new oc.ShapeUpgrade_UnifySameDomain(resultShape);
    fusor.Build();
    resultShape = fusor.Shape();
    
    // Update the current shape
    currentShape = resultShape;
    sceneShapes = [currentShape];
    
    postMessage({ "type": "Progress", "payload": { "opNumber": opNumber++, "opType": "Updating Display" } });
    
    // Re-mesh and render the updated shape
    let fullShapeEdgeHashes = {};
    let fullShapeFaceHashes = {};
    Object.assign(fullShapeEdgeHashes, ForEachEdge(currentShape, (index, edge) => { }));
    ForEachFace(currentShape, (index, face) => {
      fullShapeFaceHashes[face.HashCode(100000000)] = index;
    });
    
    let facesAndEdges = ShapeToMesh(currentShape, 0.1, fullShapeEdgeHashes, fullShapeFaceHashes);
    sceneShapes = [];
    
    postMessage({ "type": "Progress", "payload": { "opNumber": opNumber, "opType": "" } });
    
    // Send the updated mesh back
    postMessage({
      type: "combineAndRenderShapes",
      payload: [facesAndEdges, {}]
    });
    
    // Notify success
    postMessage({
      type: "engravingComplete",
      payload: { success: true }
    });
    
    console.log("Engraving completed successfully");
    
  } catch (error) {
    console.error("Engraving error:", error);
    postMessage({ "type": "Progress", "payload": { "opNumber": opNumber, "opType": "" } });
    postMessage({
      type: "engravingComplete",
      payload: { success: false, error: error.message }
    });
  }
}
messageHandlers["performEngraving"] = performEngraving;

/** Create an engraving tool from heightmap data */
function createHeightmapEngravingTool(payload) {
  const width = payload.width;
  const height = payload.height;
  const depth = payload.depth;
  const pixelData = payload.pixelData;
  const imgWidth = payload.imageWidth;
  const imgHeight = payload.imageHeight;
  const invert = payload.invert;
  
  // Determine grid resolution (balance between detail and performance)
  const gridResX = Math.min(imgWidth, 50);
  const gridResY = Math.min(imgHeight, 50);
  
  const cellWidth = width / gridResX;
  const cellHeight = height / gridResY;
  
  console.log("Creating heightmap tool with grid:", gridResX, "x", gridResY);
  
  // Create a compound to hold all the engraving boxes
  let compound = new oc.TopoDS_Compound();
  let builder = new oc.BRep_Builder();
  builder.MakeCompound(compound);
  
  let boxCount = 0;
  const threshold = 0.5; // Only engrave pixels darker than this (after invert)
  
  for (let j = 0; j < gridResY; j++) {
    for (let i = 0; i < gridResX; i++) {
      // Sample the image at this grid cell
      const imgX = Math.floor((i + 0.5) / gridResX * imgWidth);
      const imgY = Math.floor((j + 0.5) / gridResY * imgHeight);
      const pixelIndex = (imgY * imgWidth + imgX) * 4;
      
      // Get grayscale value
      const r = pixelData[pixelIndex];
      const g = pixelData[pixelIndex + 1];
      const b = pixelData[pixelIndex + 2];
      const a = pixelData[pixelIndex + 3] / 255;
      
      let gray = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      gray = gray * a + (1 - a); // Transparent = white (no engraving)
      
      if (invert) {
        gray = 1 - gray;
      }
      
      // Only create box for dark pixels (will be cut)
      if (gray < threshold) {
        // Depth proportional to darkness
        const cellDepth = depth * (1 - gray / threshold);
        
        // Calculate cell position (centered on the grid)
        const cellX = (i + 0.5) * cellWidth - width / 2;
        const cellY = (j + 0.5) * cellHeight - height / 2;
        
        // Create a small box for this cell
        try {
          let cellBox = new oc.BRepPrimAPI_MakeBox(
            cellWidth * 1.01,  // Slightly larger for overlap
            cellHeight * 1.01,
            cellDepth
          ).Shape();
          
          // Position the box
          let transform = new oc.gp_Trsf();
          transform.SetTranslation(new oc.gp_Vec(
            cellX - cellWidth * 0.505,
            cellY - cellHeight * 0.505,
            -cellDepth
          ));
          let loc = new oc.TopLoc_Location(transform);
          cellBox = cellBox.Moved(loc);
          
          builder.Add(compound, cellBox);
          boxCount++;
        } catch (e) {
          // Skip failed boxes
        }
      }
    }
    
    // Progress update every row
    if (j % 10 === 0) {
      postMessage({ "type": "Progress", "payload": { 
        "opNumber": opNumber, 
        "opType": `Creating Engraving Tool (${Math.round((j / gridResY) * 100)}%)` 
      }});
    }
  }
  
  console.log("Created", boxCount, "engraving cells");
  
  if (boxCount === 0) {
    // If no boxes were created, return a thin box as fallback
    console.log("No engraving cells created, using fallback box");
    let fallbackBox = new oc.BRepPrimAPI_MakeBox(width, height, depth * 0.1).Shape();
    let transform = new oc.gp_Trsf();
    transform.SetTranslation(new oc.gp_Vec(-width/2, -height/2, -depth * 0.1));
    let loc = new oc.TopLoc_Location(transform);
    return fallbackBox.Moved(loc);
  }
  
  return compound;
}

// Import the File IO Utilities
importScripts('./CascadeStudioFileUtils.js');
