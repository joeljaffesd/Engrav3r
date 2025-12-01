// File Import and Export Utilities

/** This function synchronously loads the "files" in the 
 * current project into the `externalFiles` dictionary upon startup.*/
function loadPrexistingExternalFiles(externalFileDict) {
  console.log("Loading Pre-Existing external files...");
  sceneShapes = []; // Reset scene shapes
  
  for (let key in externalFileDict) {
    if (key.includes(".stl")) {
        let fileData = externalFileDict[key];
        let isBinary = fileData.isBinary || false;
        let content = isBinary ? Uint8Array.from(atob(fileData.content), c => c.charCodeAt(0)) : fileData.content;
        let shape = importSTL(key, content, isBinary);
        if (shape) {
          sceneShapes.push(shape);
        }
    } else {
        let shape = importSTEPorIGES(key, externalFileDict[key].content);
        if (shape) {
          sceneShapes.push(shape);
        }
    }
  }
  
  // Render the loaded shapes
  if (sceneShapes.length > 0) {
    console.log("Pre-existing files loaded. Rendering " + sceneShapes.length + " shapes...");
    
    // Check if we have any STL meshes that bypass OpenCascade
    const hasSTLMeshes = sceneShapes.some(shape => shape && shape.type === 'STL_MESH');
    
    if (hasSTLMeshes && sceneShapes.length === 1 && sceneShapes[0].type === 'STL_MESH') {
      // Direct STL mesh rendering
      console.log("Rendering STL mesh directly");
      let sceneOptions = GUIState || { groundPlaneVisible: true, gridVisible: true };
      postMessage({ "type": "renderSTLMesh", payload: { meshData: sceneShapes[0].meshData, sceneOptions: sceneOptions } });
    } else {
      // OpenCascade shape rendering
      let meshRes = (GUIState && GUIState['MeshRes']) || 0.1;
      let sceneOptions = GUIState || { groundPlaneVisible: true, gridVisible: true };
      let response = messageHandlers["combineAndRenderShapes"]({ maxDeviation: meshRes, sceneOptions: sceneOptions });
      postMessage({ "type": "combineAndRenderShapes", payload: response });
    }
  } else {
    console.warn("No pre-existing files to load");
  }
}
messageHandlers["loadPrexistingExternalFiles"] = loadPrexistingExternalFiles;

/** This function reads a file, detecting if it's binary or text */
const loadFileSync = async (file) => {
  return new Promise((resolve, reject) => {
    try {
      const reader = new FileReaderSync();
      // For STL files, check if binary or ASCII
      if (file.name.toLowerCase().includes('.stl')) {
        // Read as ArrayBuffer to check header
        const buffer = reader.readAsArrayBuffer(file);
        const view = new Uint8Array(buffer);
        
        console.log("STL file size: " + buffer.byteLength + " bytes");
        
        // Check if it's ASCII STL (starts with "solid")
        const header = String.fromCharCode.apply(null, view.slice(0, 5));
        console.log("STL header: " + header);
        
        if (header === 'solid') {
          // ASCII STL - read as text
          console.log("Detected ASCII STL");
          resolve({ data: new FileReaderSync().readAsText(file), isBinary: false });
        } else {
          // Binary STL
          console.log("Detected Binary STL");
          resolve({ data: view, isBinary: true });
        }
      } else {
        // STEP/IGES files are always text
        resolve({ data: reader.readAsText(file), isBinary: false });
      }
    } catch (e) {
      console.error("Error reading file: ", e);
      reject(e);
    }
  });
}

/** This function synchronously loads a list of files into the 
 * `externalShapes` dictionary and renders them to the viewport. */
function loadFiles(files) {
  let extFiles = {};
  sceneShapes = [];
  let loadedCount = 0;
  
  for (let i = 0; i < files.length; i++) {
    loadFileSync(files[i]).then(async (fileData) => {
      let fileName = files[i].name;
      let importedShape = null;
      
      console.log("Processing file: " + fileName);
      
      try {
        if (fileName.toLowerCase().includes(".stl")) {
          importedShape = importSTL(fileName, fileData.data, fileData.isBinary);
        } else {
          importedShape = importSTEPorIGES(fileName, fileData.data);
        }
      } catch (e) {
        console.error("Exception importing " + fileName + ": ", e);
      }
      
      // Add the shape to the scene if import was successful
      if (importedShape) {
        sceneShapes.push(importedShape);
        console.log("Added shape to sceneShapes. Total shapes: " + sceneShapes.length);
      } else {
        console.error("Failed to import " + fileName);
      }
      
      // Store as text or base64 for serialization
      // For large binary files, chunk the conversion to avoid stack overflow
      let content;
      if (fileData.isBinary) {
        const chunkSize = 8192;
        let base64 = '';
        for (let i = 0; i < fileData.data.length; i += chunkSize) {
          const chunk = fileData.data.slice(i, i + chunkSize);
          base64 += String.fromCharCode.apply(null, chunk);
        }
        content = btoa(base64);
      } else {
        content = fileData.data;
      }
      
      extFiles[fileName] = { 
        content: content,
        isBinary: fileData.isBinary
      };
      loadedCount++;
      
      // When all files are loaded, render them
      if (loadedCount === files.length) {
        console.log("All files loaded. sceneShapes.length = " + sceneShapes.length);
        if (sceneShapes.length > 0) {
          console.log("Imports complete, rendering shapes now...");
          
          // Check if we have any STL meshes that bypass OpenCascade
          const hasSTLMeshes = sceneShapes.some(shape => shape && shape.type === 'STL_MESH');
          
          if (hasSTLMeshes && sceneShapes.length === 1 && sceneShapes[0].type === 'STL_MESH') {
            // Direct STL mesh rendering
            console.log("Rendering STL mesh directly");
            let sceneOptions = GUIState || { groundPlaneVisible: true, gridVisible: true };
            postMessage({ "type": "renderSTLMesh", payload: { meshData: sceneShapes[0].meshData, sceneOptions: sceneOptions } });
          } else {
            // OpenCascade shape rendering
            let meshRes = (GUIState && GUIState['MeshRes']) || 0.1;
            let sceneOptions = GUIState || { groundPlaneVisible: true, gridVisible: true };
            let response = messageHandlers["combineAndRenderShapes"]({ maxDeviation: meshRes, sceneOptions: sceneOptions });
            postMessage({ "type": "combineAndRenderShapes", payload: response });
          }
        } else {
          console.error("No shapes to render!");
        }
        postMessage({ "type": "loadFiles", payload: extFiles });
      }
    });
  }
}
messageHandlers["loadFiles"] = loadFiles;

/** This function parses the ASCII contents of a `.STEP` or `.IGES` 
 * File as a Shape into the `externalShapes` dictionary. */
function importSTEPorIGES(fileName, fileText) {
  // Writes the uploaded file to Emscripten's Virtual Filesystem
  oc.FS.createDataFile("/", fileName, fileText, true, true);

  // Choose the correct OpenCascade file parsers to read the CAD file
  var reader = null; let tempFilename = fileName.toLowerCase();
  if (tempFilename.endsWith(".step") || tempFilename.endsWith(".stp")) {
    reader = new oc.STEPControl_Reader();
  } else if (tempFilename.endsWith(".iges") || tempFilename.endsWith(".igs")) {
    reader = new oc.IGESControl_Reader();
  } else { console.error("opencascade.js can't parse this extension! (yet)"); }

  let readResult = reader.ReadFile(fileName);            // Read the file
  if (readResult === 1) {
    console.log(fileName + " loaded successfully!     Converting to OCC now...");
    reader.TransferRoots();                              // Translate all transferable roots to OpenCascade
    let stepShape           = reader.OneShape();         // Obtain the results of translation in one OCCT shape
    
    // Add to the externalShapes dictionary
    externalShapes[fileName] = new oc.TopoDS_Shape(stepShape);
    externalShapes[fileName].hash = stringToHash(fileName);
    console.log("Shape Import complete! Use sceneShapes.push(externalShapes['"+fileName+"']); to add it to the scene!");
    
    // Remove the file when we're done (otherwise we run into errors on reupload)
    oc.FS.unlink("/" + fileName);
    
    return externalShapes[fileName];
  } else {
    console.error("Something in OCCT went wrong trying to read " + fileName);
    return null;
  }
}

/** This function converts binary STL directly to Three.js mesh data 
 * bypassing OpenCascade entirely to avoid WASM issues */
function binarySTLtoThreeJSMesh(uint8Array) {
  try {
    console.log("Converting binary STL directly to Three.js mesh...");
    
    const dataView = new DataView(uint8Array.buffer);
    const numTriangles = dataView.getUint32(80, true);
    console.log("Number of triangles: " + numTriangles);
    
    // Create flat arrays for Three.js BufferGeometry
    const vertices = [];
    const normals = [];
    
    let offset = 84;
    
    for (let i = 0; i < numTriangles; i++) {
      // Read normal
      const nx = dataView.getFloat32(offset, true);
      const ny = dataView.getFloat32(offset + 4, true);
      const nz = dataView.getFloat32(offset + 8, true);
      
      // Read 3 vertices
      for (let v = 0; v < 3; v++) {
        const vOffset = offset + 12 + (v * 12);
        vertices.push(
          dataView.getFloat32(vOffset, true),
          dataView.getFloat32(vOffset + 4, true),
          dataView.getFloat32(vOffset + 8, true)
        );
        // Use the same normal for all 3 vertices
        normals.push(nx, ny, nz);
      }
      
      offset += 50;
    }
    
    console.log("Mesh conversion complete. Vertices: " + (vertices.length / 3));
    return { vertices: vertices, normals: normals };
  } catch (e) {
    console.error("Error converting binary STL to mesh:", e);
    throw e;
  }
}

/** This function parses the contents of an ASCII or Binary .STL File
 * and directly returns mesh data for Three.js rendering */
function importSTL(fileName, fileData, isBinary = false) {
  try {
    console.log("importSTL called for: " + fileName + ", isBinary: " + isBinary);
    console.log("fileData type: " + (fileData.constructor.name));
    
    // For STL files, bypass OpenCascade and create Three.js mesh directly
    if (isBinary) {
      const meshData = binarySTLtoThreeJSMesh(fileData);
      // Store as a special "STL mesh" object
      externalShapes[fileName] = {
        type: 'STL_MESH',
        meshData: meshData,
        hash: stringToHash(fileName)
      };
      console.log("STL mesh stored. Ready to render.");
      return externalShapes[fileName];
    } else {
      // ASCII STL - for now, show error message
      console.error("ASCII STL import not yet implemented in direct mode. Please convert to binary STL.");
      return null;
    }
  } catch (e) {
    console.error("Exception in importSTL for " + fileName + ":", e);
    return null;
  }
}

/** This function returns `currentShape` `.STEP` file content.  
 * `currentShape` is set upon the successful completion of `combineAndRenderShapes()`.  */
function saveShapeSTEP (filename = "CascadeStudioPart.step") {
  let writer = new oc.STEPControl_Writer();
  // Convert to a .STEP File
  let transferResult = writer.Transfer(currentShape, 0);
  if (transferResult === 1) {
    // Write the STEP File to the virtual Emscripten Filesystem Temporarily
    let writeResult = writer.Write(filename);
    if (writeResult === 1) {
      // Read the STEP File from the filesystem and clean up
      let stepFileText = oc.FS.readFile("/" + filename, { encoding:"utf8" });
      oc.FS.unlink("/" + filename);

      // Return the contents of the STEP File
      return stepFileText;
    }else{
      console.error("WRITE STEP FILE FAILED.");
    }
  }else{
    console.error("TRANSFER TO STEP WRITER FAILED.");
  }
}
messageHandlers["saveShapeSTEP"] = saveShapeSTEP;

/** Removes the externally imported shapes/files from the project. */ 
messageHandlers["clearExternalFiles"] = () => { 
    externalShapes = {}; 
    sceneShapes = [];
    console.log("Cleared all external files and shapes");
};
