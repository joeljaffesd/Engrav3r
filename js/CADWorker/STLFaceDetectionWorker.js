// Worker for face detection on STL meshes
// This runs in a separate thread to avoid freezing the UI

// Include the face detector class
class PlanarFaceDetector {
    constructor(vertices, normals, normalTolerance = 0.001, minFaceArea = 0.1) {
        this.vertices = vertices; // Float32Array
        this.normals = normals;   // Float32Array
        this.normalTolerance = normalTolerance;
        this.minFaceArea = minFaceArea;
        this.faces = [];
        this.triangleToFace = new Map();
    }

    /**
     * Main entry point - detects all planar faces in the geometry
     */
    detectFaces() {
        const startTime = performance.now();
        const numTriangles = this.vertices.length / 9; // 3 vertices per triangle, 3 coords per vertex
        
        postMessage({ type: 'progress', step: 'Building adjacency graph', details: `${numTriangles} triangles` });

        // Step 1: Build adjacency information
        const adjacency = this.buildAdjacency();
        
        postMessage({ type: 'progress', step: 'Grouping triangles by normal' });
        // Step 2: Group triangles by normal
        const normalGroups = this.groupByNormal();
        postMessage({ type: 'progress', step: 'Grouping complete', details: `${normalGroups.length} normal groups found` });
        
        postMessage({ type: 'progress', step: 'Finding connected components' });
        // Step 3: Find connected components within each normal group
        this.faces = [];
        let faceId = 0;
        let discardedCount = 0;
        
        for (const group of normalGroups) {
            const components = this.findConnectedComponents(group, adjacency);
            
            for (const component of components) {
                // Calculate face properties
                const area = this.calculateArea(component);
                
                // Filter out tiny faces (noise)
                if (area < this.minFaceArea) {
                    discardedCount++;
                    continue;
                }
                
                const normal = this.calculateAverageNormal(component);
                const center = this.calculateCenter(component);
                
                // Verify planarity
                if (this.isPlanar(component, normal)) {
                    const face = {
                        id: faceId,
                        triangles: Array.from(component),
                        normal: [normal.x, normal.y, normal.z],
                        area: area,
                        center: [center.x, center.y, center.z]
                    };
                    
                    this.faces.push(face);
                    
                    // Map each triangle to this face
                    for (const triIdx of component) {
                        this.triangleToFace.set(triIdx, faceId);
                    }
                    
                    faceId++;
                }
            }
        }
        
        const endTime = performance.now();
        const totalTime = (endTime - startTime).toFixed(2);
        postMessage({ type: 'progress', step: 'Detection complete', details: `${this.faces.length} faces detected${discardedCount > 0 ? `, ${discardedCount} discarded` : ''} (${totalTime}ms)` });
        
        return this.faces;
    }

    /**
     * Build adjacency map: which triangles share edges
     */
    buildAdjacency() {
        const numTriangles = this.vertices.length / 9;
        const adjacency = new Map();
        
        // Map edges to triangles
        const edgeMap = new Map();
        
        for (let i = 0; i < numTriangles; i++) {
            adjacency.set(i, new Set());
            
            // Get the three vertex indices (each triangle has 3 vertices)
            const v0 = i * 3;
            const v1 = i * 3 + 1;
            const v2 = i * 3 + 2;
            
            // Create edge keys (sorted to ensure consistency)
            const edges = [
                [v0, v1],
                [v1, v2],
                [v2, v0]
            ];
            
            for (const [a, b] of edges) {
                const edgeKey = a < b ? `${a}_${b}` : `${b}_${a}`;
                
                if (edgeMap.has(edgeKey)) {
                    // This edge is shared - add adjacency
                    const otherTri = edgeMap.get(edgeKey);
                    adjacency.get(i).add(otherTri);
                    adjacency.get(otherTri).add(i);
                } else {
                    edgeMap.set(edgeKey, i);
                }
            }
        }
        
        return adjacency;
    }

    /**
     * Group triangles by similar normal vectors
     */
    groupByNormal() {
        const numTriangles = this.normals.length / 9; // 3 normals per triangle, 3 components each
        const groups = [];
        const visited = new Set();
        
        for (let i = 0; i < numTriangles; i++) {
            if (visited.has(i)) continue;
            
            const normal = this.getTriangleNormal(i);
            const group = [i];
            visited.add(i);
            
            // Find all triangles with similar normal
            for (let j = i + 1; j < numTriangles; j++) {
                if (visited.has(j)) continue;
                
                const otherNormal = this.getTriangleNormal(j);
                
                if (this.normalsAreSimilar(normal, otherNormal)) {
                    group.push(j);
                    visited.add(j);
                }
            }
            
            groups.push(group);
        }
        
        return groups;
    }

    /**
     * Find connected components within a group using BFS
     */
    findConnectedComponents(group, adjacency) {
        const components = [];
        const visited = new Set();
        
        for (const startTri of group) {
            if (visited.has(startTri)) continue;
            
            // BFS to find all connected triangles in this group
            const component = [];
            const queue = [startTri];
            visited.add(startTri);
            
            while (queue.length > 0) {
                const tri = queue.shift();
                component.push(tri);
                
                // Check neighbors
                const neighbors = adjacency.get(tri) || new Set();
                for (const neighbor of neighbors) {
                    if (!visited.has(neighbor) && group.includes(neighbor)) {
                        visited.add(neighbor);
                        queue.push(neighbor);
                    }
                }
            }
            
            components.push(component);
        }
        
        return components;
    }

    /**
     * Get the normal vector for a triangle
     */
    getTriangleNormal(triIndex) {
        const i0 = triIndex * 9;
        const i1 = triIndex * 9 + 3;
        const i2 = triIndex * 9 + 6;
        
        const v0 = { x: this.vertices[i0], y: this.vertices[i0 + 1], z: this.vertices[i0 + 2] };
        const v1 = { x: this.vertices[i1], y: this.vertices[i1 + 1], z: this.vertices[i1 + 2] };
        const v2 = { x: this.vertices[i2], y: this.vertices[i2 + 1], z: this.vertices[i2 + 2] };
        
        const edge1 = { x: v1.x - v0.x, y: v1.y - v0.y, z: v1.z - v0.z };
        const edge2 = { x: v2.x - v0.x, y: v2.y - v0.y, z: v2.z - v0.z };
        
        // Cross product
        const normal = {
            x: edge1.y * edge2.z - edge1.z * edge2.y,
            y: edge1.z * edge2.x - edge1.x * edge2.z,
            z: edge1.x * edge2.y - edge1.y * edge2.x
        };
        
        // Normalize
        const len = Math.sqrt(normal.x * normal.x + normal.y * normal.y + normal.z * normal.z);
        return {
            x: normal.x / len,
            y: normal.y / len,
            z: normal.z / len
        };
    }

    /**
     * Check if two normals are similar within tolerance
     */
    normalsAreSimilar(n1, n2) {
        return Math.abs(n1.x - n2.x) < this.normalTolerance &&
               Math.abs(n1.y - n2.y) < this.normalTolerance &&
               Math.abs(n1.z - n2.z) < this.normalTolerance;
    }

    /**
     * Calculate average normal for a set of triangles
     */
    calculateAverageNormal(triangles) {
        const avgNormal = { x: 0, y: 0, z: 0 };
        
        for (const triIdx of triangles) {
            const normal = this.getTriangleNormal(triIdx);
            avgNormal.x += normal.x;
            avgNormal.y += normal.y;
            avgNormal.z += normal.z;
        }
        
        const len = Math.sqrt(avgNormal.x * avgNormal.x + avgNormal.y * avgNormal.y + avgNormal.z * avgNormal.z);
        return {
            x: avgNormal.x / len,
            y: avgNormal.y / len,
            z: avgNormal.z / len
        };
    }

    /**
     * Calculate total area of triangles
     */
    calculateArea(triangles) {
        let totalArea = 0;
        
        for (const triIdx of triangles) {
            const i0 = triIdx * 9;
            const i1 = triIdx * 9 + 3;
            const i2 = triIdx * 9 + 6;
            
            const v0 = { x: this.vertices[i0], y: this.vertices[i0 + 1], z: this.vertices[i0 + 2] };
            const v1 = { x: this.vertices[i1], y: this.vertices[i1 + 1], z: this.vertices[i1 + 2] };
            const v2 = { x: this.vertices[i2], y: this.vertices[i2 + 1], z: this.vertices[i2 + 2] };
            
            const edge1 = { x: v1.x - v0.x, y: v1.y - v0.y, z: v1.z - v0.z };
            const edge2 = { x: v2.x - v0.x, y: v2.y - v0.y, z: v2.z - v0.z };
            
            const cross = {
                x: edge1.y * edge2.z - edge1.z * edge2.y,
                y: edge1.z * edge2.x - edge1.x * edge2.z,
                z: edge1.x * edge2.y - edge1.y * edge2.x
            };
            
            const len = Math.sqrt(cross.x * cross.x + cross.y * cross.y + cross.z * cross.z);
            totalArea += len * 0.5;
        }
        
        return totalArea;
    }

    /**
     * Calculate geometric center of triangles
     */
    calculateCenter(triangles) {
        const center = { x: 0, y: 0, z: 0 };
        let count = 0;
        
        for (const triIdx of triangles) {
            for (let j = 0; j < 3; j++) {
                const idx = triIdx * 9 + j * 3;
                center.x += this.vertices[idx];
                center.y += this.vertices[idx + 1];
                center.z += this.vertices[idx + 2];
                count++;
            }
        }
        
        return {
            x: center.x / count,
            y: center.y / count,
            z: center.z / count
        };
    }

    /**
     * Verify that triangles actually lie on the same plane
     */
    isPlanar(triangles, normal, tolerance = 0.01) {
        // Get a point on the plane (use first vertex of first triangle)
        const firstTriIdx = triangles[0];
        const planeX = this.vertices[firstTriIdx * 9];
        const planeY = this.vertices[firstTriIdx * 9 + 1];
        const planeZ = this.vertices[firstTriIdx * 9 + 2];
        
        // Check that all vertices are close to the plane
        for (const triIdx of triangles) {
            for (let j = 0; j < 3; j++) {
                const idx = triIdx * 9 + j * 3;
                const vx = this.vertices[idx];
                const vy = this.vertices[idx + 1];
                const vz = this.vertices[idx + 2];
                
                const diffX = vx - planeX;
                const diffY = vy - planeY;
                const diffZ = vz - planeZ;
                
                const distance = Math.abs(diffX * normal.x + diffY * normal.y + diffZ * normal.z);
                
                if (distance > tolerance) {
                    return false;
                }
            }
        }
        
        return true;
    }

    /**
     * Get face IDs for all vertices (for color attribute)
     */
    getFaceIdsForVertices() {
        const numVertices = this.vertices.length / 3;
        const faceIds = new Float32Array(numVertices);
        
        // Initialize all to -1 (no face)
        for (let i = 0; i < numVertices; i++) {
            faceIds[i] = -1;
        }
        
        // Assign face IDs to vertices based on triangles
        for (const [triIdx, faceId] of this.triangleToFace.entries()) {
            for (let j = 0; j < 3; j++) {
                const vertexIdx = triIdx * 3 + j;
                faceIds[vertexIdx] = faceId;
            }
        }
        
        return faceIds;
    }
}

// Handle messages from main thread
self.onmessage = function(event) {
    const { vertices, normals } = event.data;
    
    postMessage({ type: 'progress', step: 'Starting face detection' });
    
    const detector = new PlanarFaceDetector(vertices, normals, 0.001, 0.1);
    const faces = detector.detectFaces();
    const faceIds = detector.getFaceIdsForVertices();
    
    postMessage({
        type: 'complete',
        faces: faces,
        faceIds: faceIds
    });
};
