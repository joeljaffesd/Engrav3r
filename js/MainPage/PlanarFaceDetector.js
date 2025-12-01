// Planar Face Detection for STL Meshes
// Based on PrusaSlicer's GLGizmoFlatten algorithm

class PlanarFaceDetector {
    constructor(geometry, normalTolerance = 0.001, minFaceArea = 0.01) {
        this.geometry = geometry;
        this.normalTolerance = normalTolerance;
        this.minFaceArea = minFaceArea;
        this.faces = [];
        this.triangleToFace = new Map();
    }

    /**
     * Main entry point - detects all planar faces in the geometry
     * Returns array of face objects with triangles and metadata
     */
    detectFaces() {
        const startTime = performance.now();
        const positions = this.geometry.attributes.position;
        const numTriangles = positions.count / 3;
        
        console.log(`  • Building adjacency graph (${numTriangles} triangles)...`);
        const adjStart = performance.now();

        // Step 1: Build adjacency information
        const adjacency = this.buildAdjacency();
        
        console.log(`  • Grouping triangles by normal...`);
        // Step 2: Group triangles by normal
        const normalGroups = this.groupByNormal();
        console.log(`    Found ${normalGroups.length} normal groups`);
        
        console.log(`  • Finding connected components...`);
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
                        triangles: component,
                        normal: normal,
                        area: area,
                        center: center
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
        console.log(`  • Results: ${this.faces.length} faces detected${discardedCount > 0 ? `, ${discardedCount} tiny faces discarded` : ''} (${totalTime}ms total)`);
        
        return this.faces;
    }

    /**
     * Build adjacency map: which triangles share edges
     */
    buildAdjacency() {
        const positions = this.geometry.attributes.position;
        const numTriangles = positions.count / 3;
        const adjacency = new Map();
        
        // Map edges to triangles
        const edgeMap = new Map();
        
        for (let i = 0; i < numTriangles; i++) {
            adjacency.set(i, new Set());
            
            // Get the three vertices of this triangle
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
        const positions = this.geometry.attributes.position;
        const numTriangles = positions.count / 3;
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
        const positions = this.geometry.attributes.position;
        const i0 = triIndex * 3;
        const i1 = triIndex * 3 + 1;
        const i2 = triIndex * 3 + 2;
        
        const v0 = new THREE.Vector3().fromBufferAttribute(positions, i0);
        const v1 = new THREE.Vector3().fromBufferAttribute(positions, i1);
        const v2 = new THREE.Vector3().fromBufferAttribute(positions, i2);
        
        const edge1 = new THREE.Vector3().subVectors(v1, v0);
        const edge2 = new THREE.Vector3().subVectors(v2, v0);
        
        return new THREE.Vector3().crossVectors(edge1, edge2).normalize();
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
        const avgNormal = new THREE.Vector3();
        
        for (const triIdx of triangles) {
            const normal = this.getTriangleNormal(triIdx);
            avgNormal.add(normal);
        }
        
        return avgNormal.divideScalar(triangles.length).normalize();
    }

    /**
     * Calculate total area of triangles
     */
    calculateArea(triangles) {
        const positions = this.geometry.attributes.position;
        let totalArea = 0;
        
        for (const triIdx of triangles) {
            const i0 = triIdx * 3;
            const i1 = triIdx * 3 + 1;
            const i2 = triIdx * 3 + 2;
            
            const v0 = new THREE.Vector3().fromBufferAttribute(positions, i0);
            const v1 = new THREE.Vector3().fromBufferAttribute(positions, i1);
            const v2 = new THREE.Vector3().fromBufferAttribute(positions, i2);
            
            const edge1 = new THREE.Vector3().subVectors(v1, v0);
            const edge2 = new THREE.Vector3().subVectors(v2, v0);
            
            totalArea += new THREE.Vector3().crossVectors(edge1, edge2).length() * 0.5;
        }
        
        return totalArea;
    }

    /**
     * Calculate geometric center of triangles
     */
    calculateCenter(triangles) {
        const positions = this.geometry.attributes.position;
        const center = new THREE.Vector3();
        let count = 0;
        
        for (const triIdx of triangles) {
            for (let j = 0; j < 3; j++) {
                const v = new THREE.Vector3().fromBufferAttribute(positions, triIdx * 3 + j);
                center.add(v);
                count++;
            }
        }
        
        return center.divideScalar(count);
    }

    /**
     * Verify that triangles actually lie on the same plane
     */
    isPlanar(triangles, normal, tolerance = 0.01) {
        const positions = this.geometry.attributes.position;
        
        // Get a point on the plane (use first vertex)
        const planePoint = new THREE.Vector3().fromBufferAttribute(positions, triangles[0] * 3);
        
        // Check that all vertices are close to the plane
        for (const triIdx of triangles) {
            for (let j = 0; j < 3; j++) {
                const v = new THREE.Vector3().fromBufferAttribute(positions, triIdx * 3 + j);
                const diff = new THREE.Vector3().subVectors(v, planePoint);
                const distance = Math.abs(diff.dot(normal));
                
                if (distance > tolerance) {
                    return false;
                }
            }
        }
        
        return true;
    }

    /**
     * Get the face ID for a given triangle index
     */
    getFaceIdForTriangle(triIndex) {
        return this.triangleToFace.get(triIndex);
    }

    /**
     * Add face IDs to geometry as a color attribute (like STEP files)
     */
    addFaceIdsToGeometry() {
        const positions = this.geometry.attributes.position;
        const colors = new Float32Array(positions.count * 3);
        
        // Initialize all to -1 (no face)
        for (let i = 0; i < positions.count; i++) {
            colors[i * 3] = -1;
            colors[i * 3 + 1] = 0;
            colors[i * 3 + 2] = 0;
        }
        
        // Set face IDs
        for (const [triIdx, faceId] of this.triangleToFace.entries()) {
            for (let j = 0; j < 3; j++) {
                const vertexIdx = triIdx * 3 + j;
                colors[vertexIdx * 3] = faceId;
                colors[vertexIdx * 3 + 1] = 0; // Unused
                colors[vertexIdx * 3 + 2] = 0; // Unused
            }
        }
        
        this.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        
        console.log(`  • Color attributes assigned to all vertices for face identification`);
    }
}
