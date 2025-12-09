// Engraving Worker - Handles depth calculation in a separate thread
// to prevent UI freezing

let cachedImageData = null;
let cachedHeightmap = null;
let cachedFaceData = null;

// Message handler
self.onmessage = function (e) {
  const { type, data } = e.data;

  switch (type) {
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
 * WITH robust wall generation for boolean-style cuts
 */
function subdivideFace(faceData, subdivisions = 50) {
  const { vertices, center, normal, tangent, bitangent, tangentWidth, bitangentHeight } = faceData;

  console.log('Worker: Subdividing face with', vertices.length, 'original vertices');

  // Project original face triangles to 2D U/V space for clipping
  const faceMsgTrianglesUV = [];
  if (vertices && vertices.length > 0) {
    for (let i = 0; i < vertices.length; i += 3) {
      if (i + 2 >= vertices.length) break;
      const project = (v) => {
        const dx = v.x - center.x;
        const dy = v.y - center.y;
        const dz = v.z - center.z;
        return {
          u: dx * tangent.x + dy * tangent.y + dz * tangent.z,
          v: dx * bitangent.x + dy * bitangent.y + dz * bitangent.z
        };
      };
      faceMsgTrianglesUV.push([project(vertices[i]), project(vertices[i + 1]), project(vertices[i + 2])]);
    }
  }

  // Helper: Point in Triangle Check
  const isPointInTriangle = (p, t1, t2, t3) => {
    const denom = (t2.v - t3.v) * (t1.u - t3.u) + (t3.u - t2.u) * (t1.v - t3.v);
    if (Math.abs(denom) < 1e-6) return false;
    const a = ((t2.v - t3.v) * (p.u - t3.u) + (t3.u - t2.u) * (p.v - t3.v)) / denom;
    const b = ((t3.v - t1.v) * (p.u - t3.u) + (t1.u - t3.u) * (p.v - t3.v)) / denom;
    const c = 1 - a - b;
    return a >= 0 && a <= 1 && b >= 0 && b <= 1 && c >= 0 && c <= 1;
  };

  const isPointInAnyFaceTriangle = (u, v) => {
    if (faceMsgTrianglesUV.length === 0) return true;
    const p = { u, v };
    for (const tri of faceMsgTrianglesUV) {
      if (isPointInTriangle(p, tri[0], tri[1], tri[2])) return true;
    }
    return false;
  };

  const subdividedVertices = [];
  const surfaceTriangles = [];

  // Generate grid points
  for (let i = 0; i <= subdivisions; i++) {
    for (let j = 0; j <= subdivisions; j++) {
      const u = (i / subdivisions - 0.5) * tangentWidth;
      const v = (j / subdivisions - 0.5) * bitangentHeight;
      subdividedVertices.push({
        x: center.x + u * tangent.x + v * bitangent.x,
        y: center.y + u * tangent.y + v * bitangent.y,
        z: center.z + u * tangent.z + v * bitangent.z
      });
    }
  }

  // Generate valid surface triangles and track edges
  const rowSize = subdivisions + 1;
  const edgeCounts = new Map(); // Key: "min-max", Value: count

  const addEdge = (idx1, idx2) => {
    const key = idx1 < idx2 ? `${idx1}-${idx2}` : `${idx2}-${idx1}`;
    edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
  };

  for (let i = 0; i < subdivisions; i++) {
    for (let j = 0; j < subdivisions; j++) {
      const u0 = (i / subdivisions - 0.5) * tangentWidth;
      const v0 = (j / subdivisions - 0.5) * bitangentHeight;
      const u1 = ((i + 1) / subdivisions - 0.5) * tangentWidth;
      const v1 = ((j + 1) / subdivisions - 0.5) * bitangentHeight;

      const idx = i * rowSize + j;
      const idx1 = idx;
      const idx2 = idx + 1;
      const idx3 = idx + rowSize;
      const idx4 = idx + rowSize + 1;

      // Triangle 1: (idx1, idx2, idx3)
      const c1u = (u0 + u1 + u0) / 3;
      const c1v = (v0 + v0 + v1) / 3;
      if (isPointInAnyFaceTriangle(c1u, c1v)) {
        surfaceTriangles.push(idx1, idx2, idx3);
        addEdge(idx1, idx2); addEdge(idx2, idx3); addEdge(idx3, idx1);
      }

      // Triangle 2: (idx2, idx4, idx3)
      const c2u = (u1 + u1 + u0) / 3;
      const c2v = (v0 + v1 + v1) / 3;
      if (isPointInAnyFaceTriangle(c2u, c2v)) {
        surfaceTriangles.push(idx2, idx4, idx3);
        addEdge(idx2, idx4); addEdge(idx4, idx3); addEdge(idx3, idx2);
      }
    }
  }

  // Identify boundary edges (count === 1)
  const boundaryEdges = [];
  for (const [key, count] of edgeCounts) {
    if (count === 1) {
      const [i1, i2] = key.split('-').map(Number);
      boundaryEdges.push([i1, i2]);
    }
  }

  console.log('Worker: Surface Triangles:', surfaceTriangles.length / 3);
  console.log('Worker: Boundary Edges for Walls:', boundaryEdges.length);

  // Generate Walls
  // 1. Identify all unique boundary vertices
  const boundaryVertIndices = new Set();
  boundaryEdges.forEach(e => { boundaryVertIndices.add(e[0]); boundaryVertIndices.add(e[1]); });

  // 2. Duplicate them to create "Fixed Anchors"
  // Map oldIndex -> newFixedIndex
  const fixedIndexMap = new Map();
  const originalVertexCount = subdividedVertices.length;

  boundaryVertIndices.forEach(idx => {
    const v = subdividedVertices[idx];
    const newIdx = subdividedVertices.push({ x: v.x, y: v.y, z: v.z }) - 1;
    fixedIndexMap.set(idx, newIdx);
  });

  // 3. Create Wall Triangles
  // For each boundary edge (A, B) on the surface (which will move down),
  // we connect to fixed anchors A' and B' (which stay up).
  // Wall Quad: A->B->B'->A'. Triangles: (A, B, B') and (A, B', A').
  // Note: Winding order matters. The boundary edge (A,B) assumes CCW winding for the surface.
  // The wall should face OUT.
  // We need to check winding order relative to the surface normal?
  // Simpler: Just generate double-sided walls (4 triangles) or consistently oriented walls.
  // Since we don't know which side is "out" easily without analysing the edge direction relative to the triangle...
  // Wait. We tracked edges from CCW triangles.
  // A "Boundary Edge" (A, B) comes from a triangle (A, B, C).
  // So (A, B) is CCW around the surface normal.
  // The Wall should go DOWN.
  // (A, B) are on top. (A', B') are on bottom (anchors).
  // Standard Wall: (B, A, A') and (B, A', B')?
  // Let's assume double-sided rendering in shader for safety, but try for consistent.
  // Let's just create the triangles.

  const triangles = [...surfaceTriangles];

  boundaryEdges.forEach(([i1, i2]) => {
    const fixed1 = fixedIndexMap.get(i1);
    const fixed2 = fixedIndexMap.get(i2);

    // Triangle 1: i1 -> i2 -> fixed2
    triangles.push(i1, i2, fixed2);
    // Triangle 2: i1 -> fixed2 -> fixed1
    triangles.push(i1, fixed2, fixed1);

    // Back face (optional, but good for robustness)
    triangles.push(fixed2, i2, i1);
    triangles.push(fixed1, fixed2, i1);
  });

  return {
    vertices: subdividedVertices,
    triangles: triangles,
    fixedStartIndex: originalVertexCount
  };
}

/**
 * Calculate depth preview with the given depth value
 */
function calculateDepthPreview(data) {
  const { depth } = data;

  if (!cachedImageData || !cachedFaceData) {
    self.postMessage({ type: 'depthCalculated', success: false, error: 'Not initialized' });
    return;
  }

  try {
    // Subdivide the face (generate surface + walls)
    const subdivided = subdivideFace(cachedFaceData, 100);

    // Calculate displacements
    const vertexDisplacements = calculateVertexDisplacements(depth, subdivided.vertices, subdivided.fixedStartIndex);

    self.postMessage({
      type: 'depthCalculated',
      success: true,
      result: {
        depth: depth,
        subdividedVertices: subdivided.vertices,
        triangles: subdivided.triangles,
        vertexDisplacements: vertexDisplacements
      }
    });

  } catch (error) {
    console.error('Worker: Calculation error:', error);
    self.postMessage({ type: 'depthCalculated', success: false, error: error.message });
  }
}

/**
 * Calculate vertex displacements based on heightmap and depth
 */
function calculateVertexDisplacements(depth, vertices, fixedStartIndex) {
  if (!cachedFaceData || !cachedImageData) return null;

  const verts = vertices || cachedFaceData.vertices;
  const { center, normal, tangent, bitangent, tangentWidth, bitangentHeight } = cachedFaceData;
  const { heightmap, width, height, scale, posX, posY, rotation } = cachedImageData;

  const scaledTangentWidth = tangentWidth * scale;
  const scaledBitangentHeight = bitangentHeight * scale;

  const displacements = [];
  const limit = fixedStartIndex !== undefined ? fixedStartIndex : verts.length;

  for (let i = 0; i < verts.length; i++) {
    // If it's a fixed anchor, valid replacement is 0
    if (i >= limit) {
      displacements.push({ x: 0, y: 0, z: 0 });
      continue;
    }

    const vertex = verts[i];
    const dx = vertex.x - center.x;
    const dy = vertex.y - center.y;
    const dz = vertex.z - center.z;

    // U/V projection
    const u = dx * tangent.x + dy * tangent.y + dz * tangent.z;
    const v = dx * bitangent.x + dy * bitangent.y + dz * bitangent.z;

    // Texture sampling
    const offsetU = u - (posX / 100) * tangentWidth;
    const offsetV = v - (posY / 100) * bitangentHeight;
    const cos = Math.cos(rotation * Math.PI / 180);
    const sin = Math.sin(rotation * Math.PI / 180);
    const rotatedU = offsetU * cos - offsetV * sin;
    const rotatedV = offsetU * sin + offsetV * cos;

    const texU = (rotatedU / scaledTangentWidth) + 0.5;
    const texV = (rotatedV / scaledBitangentHeight) + 0.5;

    let heightValue = 0;
    if (texU >= 0 && texU <= 1 && texV >= 0 && texV <= 1) {
      const pixelX = Math.floor(texU * (width - 1));
      const pixelY = Math.floor(texV * (height - 1));
      heightValue = heightmap[pixelY * width + pixelX] || 0;
    }

    // PURE DISPLACEMENT (No Edge Masking/Sloping)
    const d = -heightValue * depth;
    displacements.push({
      x: normal.x * d,
      y: normal.y * d,
      z: normal.z * d
    });
  }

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
