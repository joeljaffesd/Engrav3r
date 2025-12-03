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
    const vertexDisplacements = calculateVertexDisplacements(depth);
    console.log('Worker: Calculated displacements for', vertexDisplacements ? vertexDisplacements.length : 0, 'vertices');
    
    const result = {
      depth: depth,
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
function calculateVertexDisplacements(depth) {
  if (!cachedFaceData || !cachedImageData) {
    console.log('Worker: Missing cached data');
    return null;
  }
  
  const { vertices, center, normal, tangent, bitangent, tangentWidth, bitangentHeight } = cachedFaceData;
  const { heightmap, width, height, scale, posX, posY, rotation } = cachedImageData;
  
  console.log('Worker: Calculating displacements for', vertices.length, 'vertices');
  console.log('Worker: Image dimensions:', width, 'x', height);
  console.log('Worker: Face dimensions:', tangentWidth, 'x', bitangentHeight);
  console.log('Worker: Scale:', scale, 'Position:', posX, posY, 'Rotation:', rotation);
  
  // Calculate the actual scaled dimensions
  const scaledTangentWidth = tangentWidth * scale;
  const scaledBitangentHeight = bitangentHeight * scale;
  
  // Calculate displacements for each vertex
  const displacements = [];
  let nonZeroCount = 0;
  
  for (let i = 0; i < vertices.length; i++) {
    const vertex = vertices[i];
    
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
  
  console.log('Worker: Non-zero displacements:', nonZeroCount, 'out of', vertices.length);
  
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
