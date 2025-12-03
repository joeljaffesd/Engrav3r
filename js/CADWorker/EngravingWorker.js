// Engraving Worker - Handles depth calculation in a separate thread
// to prevent UI freezing

let cachedImageData = null;
let cachedHeightmap = null;
let cachedFaceData = null;

// Message handler
self.onmessage = function(e) {
  const { type, data } = e.data;
  
  switch(type) {
    case 'initialize':
      initializeEngraving(data);
      break;
    case 'calculateDepth':
      calculateDepthPreview(data);
      break;
    case 'clear':
      clearCache();
      break;
    default:
      console.error('Unknown message type:', type);
  }
};

/**
 * Initialize engraving data (cache the image and face data)
 */
function initializeEngraving(data) {
  const { imageWidth, imageHeight, imagePixels, faceData, scale, posX, posY, rotation, invert } = data;
  
  try {
    // Convert pixel data to grayscale heightmap (0-1 range)
    const heightmap = new Float32Array(imageWidth * imageHeight);
    for (let i = 0; i < imagePixels.length; i += 4) {
      const idx = i / 4;
      // Convert to grayscale using luminance formula
      const gray = (0.299 * imagePixels[i] + 0.587 * imagePixels[i + 1] + 0.114 * imagePixels[i + 2]) / 255;
      heightmap[idx] = invert ? (1 - gray) : gray;
    }
    
    cachedImageData = {
      width: imageWidth,
      height: imageHeight,
      heightmap: heightmap,
      scale: scale,
      posX: posX,
      posY: posY,
      rotation: rotation,
      invert: invert
    };
    
    // Cache face data
    cachedFaceData = faceData;
    
    // Send success message
    self.postMessage({
      type: 'initialized',
      success: true
    });
    
  } catch (error) {
    self.postMessage({
      type: 'initialized',
      success: false,
      error: error.message
    });
  }
}

/**
 * Subdivide face into a denser mesh for detailed engraving
 */
function subdivideFace(faceData, subdivisions = 50) {
  const { vertices, center, normal, tangent, bitangent, tangentWidth, bitangentHeight } = faceData;
  
  console.log('Worker: Subdividing face with', vertices.length, 'original vertices');
  console.log('Worker: Target subdivision:', subdivisions, 'x', subdivisions);
  
  // Create a grid of vertices across the face bounds
  const subdividedVertices = [];
  const triangles = [];
  
  // Generate grid points
  for (let i = 0; i <= subdivisions; i++) {
    for (let j = 0; j <= subdivisions; j++) {
      // Calculate position in tangent/bitangent space (-0.5 to 0.5)
      const u = (i / subdivisions - 0.5) * tangentWidth;
      const v = (j / subdivisions - 0.5) * bitangentHeight;
      
      // Convert to world space
      const vertex = {
        x: center.x + u * tangent.x + v * bitangent.x,
        y: center.y + u * tangent.y + v * bitangent.y,
        z: center.z + u * tangent.z + v * bitangent.z
      };
      
      subdividedVertices.push(vertex);
    }
  }
  
  // Generate triangles (two triangles per grid cell)
  const rowSize = subdivisions + 1;
  for (let i = 0; i < subdivisions; i++) {
    for (let j = 0; j < subdivisions; j++) {
      const idx = i * rowSize + j;
      const idx1 = idx;
      const idx2 = idx + 1;
      const idx3 = idx + rowSize;
      const idx4 = idx + rowSize + 1;
      
      // First triangle
      triangles.push(idx1, idx2, idx3);
      // Second triangle
      triangles.push(idx2, idx4, idx3);
    }
  }
  
  console.log('Worker: Created', subdividedVertices.length, 'subdivided vertices and', triangles.length / 3, 'triangles');
  
  return {
    vertices: subdividedVertices,
    triangles: triangles
  };
}

/**
 * Calculate depth preview with the given depth value
 */
function calculateDepthPreview(data) {
  const { depth } = data;
  
  console.log('Worker: Calculating depth preview with depth:', depth);
  
  if (!cachedImageData || !cachedFaceData) {
    console.log('Worker: Not initialized - missing data');
    self.postMessage({
      type: 'depthCalculated',
      success: false,
      error: 'Not initialized'
    });
    return;
  }
  
  try {
    // Subdivide the face for detailed engraving
    const subdivided = subdivideFace(cachedFaceData, 100);
    
    // Calculate displacements for subdivided vertices
    const vertexDisplacements = calculateVertexDisplacements(depth, subdivided.vertices);
    console.log('Worker: Calculated displacements for', vertexDisplacements ? vertexDisplacements.length : 0, 'vertices');
    
    const result = {
      depth: depth,
      subdividedVertices: subdivided.vertices,
      triangles: subdivided.triangles,
      vertexDisplacements: vertexDisplacements
    };
    
    self.postMessage({
      type: 'depthCalculated',
      success: true,
      result: result
    });
    
  } catch (error) {
    console.error('Worker: Calculation error:', error);
    self.postMessage({
      type: 'depthCalculated',
      success: false,
      error: error.message
    });
  }
}

/**
 * Calculate vertex displacements based on heightmap and depth
 */
function calculateVertexDisplacements(depth, vertices) {
  if (!cachedFaceData || !cachedImageData) {
    console.log('Worker: Missing cached data');
    return null;
  }
  
  // Use provided vertices (subdivided) or original vertices
  const verts = vertices || cachedFaceData.vertices;
  const { center, normal, tangent, bitangent, tangentWidth, bitangentHeight } = cachedFaceData;
  const { heightmap, width, height, scale, posX, posY, rotation } = cachedImageData;
  
  console.log('Worker: Calculating displacements for', verts.length, 'vertices');
  console.log('Worker: Image dimensions:', width, 'x', height);
  console.log('Worker: Face dimensions:', tangentWidth, 'x', bitangentHeight);
  console.log('Worker: Scale:', scale, 'Position:', posX, posY, 'Rotation:', rotation);
  
  // Calculate the actual scaled dimensions
  const scaledTangentWidth = tangentWidth * scale;
  const scaledBitangentHeight = bitangentHeight * scale;
  
  // Calculate displacements for each vertex
  const displacements = [];
  let nonZeroCount = 0;
  
  for (let i = 0; i < verts.length; i++) {
    const vertex = verts[i];
    
    // Transform vertex to face-local coordinates
    const relPos = {
      x: vertex.x - center.x,
      y: vertex.y - center.y,
      z: vertex.z - center.z
    };
    
    // Project onto tangent/bitangent plane
    const u = (relPos.x * tangent.x + relPos.y * tangent.y + relPos.z * tangent.z);
    const v = (relPos.x * bitangent.x + relPos.y * bitangent.y + relPos.z * bitangent.z);
    
    // Apply position offset (convert from percentage to actual units)
    const offsetU = u - (posX / 100) * tangentWidth;
    const offsetV = v - (posY / 100) * bitangentHeight;
    
    // Apply rotation
    const cos = Math.cos(rotation * Math.PI / 180);
    const sin = Math.sin(rotation * Math.PI / 180);
    const rotatedU = offsetU * cos - offsetV * sin;
    const rotatedV = offsetU * sin + offsetV * cos;
    
    // Convert to UV coordinates (0-1) based on scaled dimensions
    const texU = (rotatedU / scaledTangentWidth) + 0.5;
    const texV = (rotatedV / scaledBitangentHeight) + 0.5;
    
    // Sample heightmap
    let heightValue = 0;
    if (texU >= 0 && texU <= 1 && texV >= 0 && texV <= 1) {
      const pixelX = Math.floor(texU * (width - 1));
      const pixelY = Math.floor(texV * (height - 1));
      const idx = pixelY * width + pixelX;
      heightValue = heightmap[idx] || 0;
      if (heightValue > 0) nonZeroCount++;
    }
    
    // Calculate displacement along normal (negative to engrave inward)
    const displacement = -heightValue * depth;
    displacements.push({
      x: normal.x * displacement,
      y: normal.y * displacement,
      z: normal.z * displacement
    });
  }
  
  console.log('Worker: Non-zero displacements:', nonZeroCount, 'out of', verts.length);
  
  return displacements;
}

/**
 * Clear cached data
 */
function clearCache() {
  cachedImageData = null;
  cachedHeightmap = null;
  cachedFaceData = null;
  
  self.postMessage({
    type: 'cleared',
    success: true
  });
}
