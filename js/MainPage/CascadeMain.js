// This script governs the layout and intialization of all of the sub-windows
// If you're looking for the internals of the CAD System, they're in /js/CADWorker
// If you're looking for the 3D Three.js Viewport, they're in /js/MainPage/CascadeView*

var myLayout, monacoEditor, threejsViewport,
    consoleContainer, consoleGolden, codeContainer, gui,
    GUIState, guiSeparatorAdded = false, userGui = false, count = 0, //focused = true,
    messageHandlers = {},
    startup, file = {}, realConsoleLog;
window.workerWorking = false;

let starterCode = 
`// Welcome to Cascade Studio!   Here are some useful functions:
//  Translate(), Rotate(), Scale(), Mirror(), Union(), Difference(), Intersection()
//  Box(), Sphere(), Cylinder(), Cone(), Text3D(), Polygon()
//  Offset(), Extrude(), RotatedExtrude(), Revolve(), Pipe(), Loft(), 
//  FilletEdges(), ChamferEdges(),
//  Slider(), Checkbox(), TextInput(), Dropdown()

let holeRadius = Slider("Radius", 30 , 20 , 40);

let sphere     = Sphere(50);
let cylinderZ  =                     Cylinder(holeRadius, 200, true);
let cylinderY  = Rotate([0,1,0], 90, Cylinder(holeRadius, 200, true));
let cylinderX  = Rotate([1,0,0], 90, Cylinder(holeRadius, 200, true));

Translate([0, 0, 50], Difference(sphere, [cylinderX, cylinderY, cylinderZ]));

Translate([-25, 0, 40], Text3D("Hi!", 36, 0.15, 'Consolas'));

// Don't forget to push imported or oc-defined shapes into sceneShapes to add them to the workspace!`;

function initialize(projectContent = null) {
    this.searchParams = new URLSearchParams(window.location.search || window.location.hash.substr(1))

    // Load the initial Project from - "projectContent", or the URL
    let loadFromURL     = this.searchParams.has("code")
    // Set up the Windowing/Docking/Layout System  ---------------------------------------

    // Load a project from the Gallery
    if (projectContent) {
        // Destroy old config, load new one
        if(myLayout != null){
            myLayout.destroy();
            myLayout = null;
        }
        myLayout = new GoldenLayout(JSON.parse(projectContent));

    // Else load a project from the URL or create a new one from scratch
    } else {
        let codeStr = starterCode;
        GUIState = {};
        if (loadFromURL) {
            codeStr  = decode(this.searchParams.get("code"));
            GUIState = JSON.parse(decode(this.searchParams.get("gui")));
        }

        // Define the Default Golden Layout
        // CAD View Full Screen with Console on the Bottom
        myLayout = new GoldenLayout({
            content: [{
                type: 'column',
                content: [{
                    type: 'component',
                    componentName: 'cascadeView',
                    title: 'CAD View',
                    componentState: GUIState,
                    isClosable: false
                }, {
                    type: 'component',
                    componentName: 'console',
                    title: 'Console',
                    componentState: {},
                    height: 20.0,
                    isClosable: false
                }]
            }],
            settings: {
                showPopoutIcon: false,
                showMaximiseIcon: false,
                showCloseIcon: false
            }
        });

    }

    // Set up the Dockable Monaco Code Editor
    myLayout.registerComponent('codeEditor', function (container, state) {
        myLayout.on("initialised", () => {
            // Destroy the existing editor if it exists
            if (monacoEditor) {
                monaco.editor.getModels().forEach(model => model.dispose());
                monacoEditor = null;
            }

            // Set the Monaco Language Options
            monaco.languages.typescript.typescriptDefaults.setCompilerOptions({
                allowNonTsExtensions: true,
                moduleResolution: monaco.languages.typescript.ModuleResolutionKind.NodeJs,
            });
            monaco.languages.typescript.typescriptDefaults.setEagerModelSync(true);

            // Import Typescript Intellisense Definitions for the relevant libraries...
            var extraLibs = [];
            let prefix = window.location.href.startsWith("https://zalo.github.io/") ? "/CascadeStudio/" : "";
            // opencascade.js Typescript Definitions...
            fetch(prefix + "node_modules/opencascade.js/dist/oc.d.ts").then((response) => {
                response.text().then(function (text) {
                    extraLibs.push({ content: text, filePath: 'file://' + prefix + 'node_modules/opencascade.js/dist/oc.d.ts' });
                });
            }).catch(error => console.log(error.message));

            // Three.js Typescript definitions...
            fetch(prefix + "node_modules/three/build/three.d.ts").then((response) => {
                response.text().then(function (text) {
                    extraLibs.push({ content: text, filePath: 'file://' + prefix + 'node_modules/three/build/three.d.ts' });
                });
            }).catch(error => console.log(error.message));

            // CascadeStudio Typescript Definitions...
            fetch(prefix + "js/StandardLibraryIntellisense.ts").then((response) => {
                response.text().then(function (text) {
                    extraLibs.push({ content: text, filePath: 'file://' + prefix + 'js/StandardLibraryIntellisense.d.ts' });
                    monaco.editor.createModel("", "typescript"); //text
                    monaco.languages.typescript.typescriptDefaults.setExtraLibs(extraLibs);
                });
            }).catch(error => console.log(error.message));

            // Check for code serialization as an array
            codeContainer = container;
            if (isArrayLike(state.code)) {
                let codeString = "";
                for (let i = 0; i < state.code.length; i++) {
                    codeString += state.code[i] + "\n";
                }
                codeString = codeString.slice(0,-1);
                state.code = codeString;
                container.setState({ code: codeString });
            }

            // Initialize the Monaco Code Editor inside this dockable container
            monacoEditor = monaco.editor.create(container.getElement().get(0), {
                value: state.code,
                language: "typescript",
                theme: "vs-dark",
                automaticLayout: true,
                minimap: { enabled: false }//,
                //model: null
            });

            // Collapse all Functions in the Editor to suppress library clutter -----------------
            let codeLines = state.code.split(/\r\n|\r|\n/);
            let collapsed = []; let curCollapse = null;
            for (let li = 0; li < codeLines.length; li++) {
                if (codeLines[li].startsWith("function")) {
                    curCollapse = { "startLineNumber": (li + 1) };
                } else if (codeLines[li].startsWith("}") && curCollapse !== null) {
                    curCollapse["endLineNumber"] = (li + 1);
                    collapsed.push(curCollapse);
                    curCollapse = null;
                }
            }
            let mergedViewState = Object.assign(monacoEditor.saveViewState(), {
                "contributionsState": {
                    "editor.contrib.folding": {
                        "collapsedRegions": collapsed, 
                        "lineCount": codeLines.length,
                        "provider": "indent" 
                    },
                    "editor.contrib.wordHighlighter": false 
                }
            });
            monacoEditor.restoreViewState(mergedViewState);
            // End Collapsing All Functions -----------------------------------------------------
            
            /** This function triggers the evaluation of the editor code 
             *  inside the CAD Worker thread.*/
            monacoEditor.evaluateCode = (saveToURL = false) => {
                // Don't evaluate if the `window.workerWorking` flag is true
                if (window.workerWorking) { return; }

                // Set the "window.workerWorking" flag, so we don't submit 
                // multiple jobs to the worker thread simultaneously
                window.workerWorking = true;

                // Refresh these every so often to ensure we're always getting intellisense
                monaco.languages.typescript.typescriptDefaults.setExtraLibs(extraLibs);

                // Retrieve the code from the editor window as a string
                let newCode = monacoEditor.getValue();

                // Clear Inline Monaco Editor Error Highlights
                monaco.editor.setModelMarkers(monacoEditor.getModel(), 'test', []);

                // Refresh the GUI Panel
                if (gui) {
                    gui.dispose();
                }

                gui = new Tweakpane.Pane({
                    title: 'Cascade Control Panel',
                    container: document.getElementById('guiPanel')
                });
                guiSeparatorAdded = false;
                userGui = false;
                messageHandlers["addButton"]({ name: "Evaluate", label: "Function", callback: () => { monacoEditor.evaluateCode(true) } });
                messageHandlers["addSlider"]({ name: "MeshRes", default: 0.1, min: 0.01, max: 2, step: 0.01, dp: 2 });
                messageHandlers["addCheckbox"]({ name: "Cache?", default: true });
                messageHandlers["addCheckbox"]({ name: "GroundPlane?", default: true });
                messageHandlers["addCheckbox"]({ name: "Grid?", default: true });
                userGui = true;
                // Remove any existing Transform Handles that could be laying around
                threejsViewport.clearTransformHandles();

                // Set up receiving files from the worker thread
                // This lets users download arbitrary information 
                // from the CAD engine via the `saveFile()` function
                messageHandlers["saveFile"] = (payload) => {
                    let link = document.createElement("a");
                    link.href = payload.fileURL;
                    link.download = payload.filename;
                    link.click();
                };

                // Send the current editor code and GUI state to the Worker thread
                // This is where the magic happens!
                cascadeStudioWorker.postMessage({
                    "type": "Evaluate",
                    payload: {
                        "code": newCode,
                        "GUIState": GUIState
                    }
                });

                // After evaluating, assemble all of the objects in the "workspace" 
                // and begin saving them out
                cascadeStudioWorker.postMessage({
                    "type": "combineAndRenderShapes",
                // TODO: GUIState[] may be referenced upon transfer and not copied (checkboxes are false after reload although the default is true
                    payload: { maxDeviation: GUIState["MeshRes"], sceneOptions: { groundPlaneVisible: GUIState["GroundPlane?"], gridVisible: GUIState["Grid?"] } }
                });

                // Saves the current code to the project
                container.setState({ code: newCode });

                // Determine whether to save the code + gui (no external files) 
                // to the URL depending on the current mode of the editor.
                if (saveToURL) {
                    console.log("Saved to URL!"); //Generation Complete! 
                    window.history.replaceState({}, 'Cascade Studio',
                      new URL(location.pathname + "#code=" + encode(newCode) + "&gui=" + encode(JSON.stringify(GUIState)), location.href).href
                    );
                }

                // Print a friendly message (to which we'll append progress updates)
                console.log("Generating Model");
            };

            // Code editor keyboard handlers removed since editor is no longer present
        });
    });

    // Set up the Dockable Three.js 3D Viewport for viewing the CAD Model
    myLayout.registerComponent('cascadeView', function (container, state) {
        GUIState = state;
        container.setState(GUIState);
        myLayout.on("initialised", () => {
            // Destroy the existing editor if it exists
            if (threejsViewport) {
                threejsViewport.active = false;
                threejsViewport = null;
            }

            let floatingGUIContainer = document.createElement("div");
            floatingGUIContainer.className = 'gui-panel';
            floatingGUIContainer.id = "guiPanel";
            container.getElement().get(0).appendChild(floatingGUIContainer);
            
            // Create engraving selection indicator
            let engravingIndicator = document.createElement("div");
            engravingIndicator.className = 'engraving-indicator';
            engravingIndicator.id = "engravingIndicator";
            engravingIndicator.innerHTML = '<div class="title">✓ Face Selected for Engraving</div><div class="info" id="engravingInfo">Face Index: --</div>';
            container.getElement().get(0).appendChild(engravingIndicator);
            
            // Create engraving mode instructions
            let engravingInstructions = document.createElement("div");
            engravingInstructions.className = 'engraving-instructions';
            engravingInstructions.id = "engravingInstructions";
            engravingInstructions.textContent = 'Click on a face to select it for engraving';
            container.getElement().get(0).appendChild(engravingInstructions);
            
            threejsViewport = new CascadeEnvironment(container);
        });
    });

    // Set up the Error and Status Reporting Dockable Console Window
    myLayout.registerComponent('console', function (container) {
        consoleGolden = container;
        consoleContainer = document.createElement("div");
        container.getElement().get(0).appendChild(consoleContainer);
        container.getElement().get(0).style.overflow  = 'auto';
        container.getElement().get(0).style.boxShadow = "inset 0px 0px 3px rgba(0,0,0,0.75)";

        // This should allow objects with circular references to print to the text console
        let getCircularReplacer = () => {
            let seen = new WeakSet();
            return (key, value) => {
                if (typeof value === "object" && value !== null) {
                    if (seen.has(value)) { return; }
                    seen.add(value);
                }
                return value;
            };
        };

        // Overwrite the existing logging/error behaviour to print messages to the Console window
        if (!realConsoleLog) {
            let alternatingColor = true;
            realConsoleLog = console.log;
            console.log = function (message) {
                let newline = document.createElement("div");
                newline.style.fontFamily = "monospace";
                newline.style.color = (alternatingColor = !alternatingColor) ? "LightGray" : "white";
                newline.style.fontSize = "1.2em";
                if (message !== undefined) {
                    let messageText = JSON.stringify(message, getCircularReplacer());
                    if (messageText.startsWith('"')) { messageText = messageText.slice(1, -1); }
                    newline.innerHTML = "&gt;  " + messageText;
                } else {
                    newline.innerHTML = "undefined";
                }
                consoleContainer.appendChild(newline);
                consoleContainer.parentElement.scrollTop = consoleContainer.parentElement.scrollHeight;
                realConsoleLog.apply(console, arguments);
            };
            // Call this console.log when triggered from the WASM
            messageHandlers["log"  ] = (payload) => { console.log(payload); };
            messageHandlers["error"] = (payload) => { window.workerWorking = false; console.error(payload); };

            // Print Errors in Red
            window.onerror = function (err, url, line, colno, errorObj) {
                let newline = document.createElement("div");
                newline.style.color = "red";
                newline.style.fontFamily = "monospace";
                newline.style.fontSize = "1.2em";
                let errorText = JSON.stringify(err, getCircularReplacer());
                if (errorText.startsWith('"')) { errorText = errorText.slice(1, -1); }
                newline.innerHTML = "Line " + line + ": " + errorText;
                consoleContainer.appendChild(newline);
                consoleContainer.parentElement.scrollTop = consoleContainer.parentElement.scrollHeight;

                // Error highlighting removed since code editor is not present
            };

            // If we've received a progress update from the Worker Thread, append it to our previous message
            messageHandlers["Progress"] = (payload) => {
                // Add a dot to the progress indicator for each progress message we find in the queue
                consoleContainer.parentElement.lastElementChild.lastElementChild.innerText =
                    "> Generating Model" + ".".repeat(payload.opNumber) + ((payload.opType)? " ("+payload.opType+")" : "");
            };

            // Print friendly welcoming messages
            console.log("Welcome to Cascade Studio!");
            console.log("Loading CAD Kernel...");
        }
    });

    // onbeforeunload doesn't get triggered in time to do any good
    //window.onbeforeunload = function () {}
    //window.onblur  = () => { focused = false; }
    //window.onfocus = () => { focused = true; }
    //document.onblur = window.onblur; document.onfocus = window.onfocus;

    // Resize the layout when the browser resizes
    window.onorientationchange = function (event) {
        myLayout.updateSize(window.innerWidth, window.innerHeight -
            document.getElementsByClassName('topnav')[0].offsetHeight);
    };

    // Initialize the Layout
    myLayout.init();
    myLayout.updateSize(window.innerWidth, window.innerHeight -
        document.getElementById('topnav').offsetHeight);

    // If the Main Page loads before the CAD Worker, register a 
    // callback to start the model evaluation when the CAD is ready.
    messageHandlers["startupCallback"] = () => {
        startup = function () {
            // Try to restore geometry from localStorage first
            let curState = loadGeometryFromLocalStorage();
            
            // If no localStorage data, try to get from consoleGolden state
            if (!curState) {
                curState = consoleGolden.getState();
            }
            
            // Reimport any previously imported STEP/IGES Files
            if (curState && Object.keys(curState).length > 0) {
                console.log("Reloading geometry...");
                cascadeStudioWorker.postMessage({
                    "type": "loadPrexistingExternalFiles",
                    payload: curState
                });
            }
            // Ready for user input - no demo geometry on startup
            console.log("Cascade Studio ready. Import a STEP, IGES, or STL file to view geometry.");
        }
        // Call the startup if we're ready when the wasm is ready
        startup();
    }
    // Otherwise, enqueue that call for when the Main Page is ready
    if (startup) { startup(); }

    // Register callbacks from the CAD Worker to add Sliders, Buttons, and Checkboxes to the UI
    // TODO: Enqueue these so the sliders are added/removed at the same time to eliminate flashing
    messageHandlers["addSlider"] = (payload) => {
        if (!(payload.name in GUIState)) { GUIState[payload.name] = payload.default; }
        const params = {
            min: payload.min,
            max: payload.max,
            step: payload.step,
        };
        if (payload.dp) {
            params.format = v => v.toFixed(payload.dp);
        }

        addGuiSeparator();
        const slider = gui.addInput(
            GUIState,
            payload.name,
            params
        );

        if (payload.realTime) {
            slider.on('change', e => {
                if (e.last) {
                    delayReloadEditor();
                }
            });
        }
    }
    messageHandlers["addButton"] = (payload) => {
        addGuiSeparator();
        gui.addButton({ title: payload.name, label: payload.label }).on('click', payload.callback);
    }

    messageHandlers["addCheckbox"] = (payload) => {
        if (!(payload.name in GUIState)) { GUIState[payload.name] = payload.default || false; }
        addGuiSeparator();
        gui.addInput(GUIState, payload.name).on('change', () => {
            delayReloadEditor();
        })
    }

    messageHandlers["addTextbox"] = (payload) => {
        if (!(payload.name in GUIState)) { GUIState[payload.name] = payload.default || ''; }
        addGuiSeparator();
        const input = gui.addInput(GUIState, payload.name)
        if (payload.realTime) {
            input.on('change', e => {
                if (e.last) {
                    delayReloadEditor();
                }
            })
        }
    }

    messageHandlers['addDropdown'] = (payload) => {
        if (!(payload.name in GUIState)) { GUIState[payload.name] = payload.default || ''; }
        const options = payload.options || {}

        addGuiSeparator();
        const input = gui.addInput(GUIState, payload.name, { options })
        if (payload.realTime) {
            input.on('change', e => {
                if (e.last) {
                    delayReloadEditor();
                }
            })
        }
    }

    messageHandlers["resetWorking"] = () => { window.workerWorking = false; }
}

function addGuiSeparator() {
    if (userGui && !guiSeparatorAdded) {
        guiSeparatorAdded = true;
        gui.addSeparator();
    }
}

/* Workaround for Tweakpane errors when tearing down gui during change event callbacks */
function delayReloadEditor() {
    // No editor to reload in viewport-only mode
}

async function getNewFileHandle(desc, mime, ext, open = false) {
    const options = {
      types: [
        {
          description: desc,
          accept: {
            [mime]: ['.' + ext],
          },
        },
      ],
    };
    if (open) {
        return await window.showOpenFilePicker(options);
    } else {
        return await window.showSaveFilePicker(options);
    }
}

async function writeFile(fileHandle, contents) {
    // Create a FileSystemWritableFileStream to write to.
    const writable = await fileHandle.createWritable();
    // Write the contents of the file to the stream.
    await writable.write(contents);
    // Close the file and write the contents to disk.
    await writable.close();
}

/** This function serializes the Project's current state 
 * into a `.json` file and saves it to the selected location. */
async function saveProject() {
    if (!file.handle) {
        file.handle = await getNewFileHandle(
            "Cascade Studio project files",
            "application/json",
            "json"
        );
    }

    writeFile(file.handle, JSON.stringify(myLayout.toConfig(), null, 2)).then(() => {
        console.log("Saved project to " + file.handle.name);
    });
}

async function downloadFile(data, name, mime, ext) {
    const blob = new Blob([data], { type: mime });
    const a = document.createElement("a");
    a.download = name + "." + ext;
    a.style.display = "none";
    a.href = window.URL.createObjectURL(blob);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(a.href);
}

/** This loads a .json file as the currentProject.*/
const loadProject = async () => {
    // Don't allow loading while the worker is working to prevent race conditions.
    if (window.workerWorking) { return; }

    // Load Project .json from a file
    [file.handle] = await getNewFileHandle(
        'Cascade Studio project files',
        'application/json',
        'json',
        open = true
    );
    let fileSystemFile = await file.handle.getFile();
    let jsonContent = await fileSystemFile.text();
    window.history.replaceState({}, 'Cascade Studio','?');
    initialize(projectContent=jsonContent);
    codeContainer.setTitle(file.handle.name);
    file.content = monacoEditor.getValue();
}

/** This function triggers the CAD WebWorker to 
 * load one or more  .stl, .step, or .iges files. */
function loadFiles(fileElementID = "files") {
    // Ask the worker thread to load these files... 
    // I can already feel this not working...
    let fileInput = document.getElementById(fileElementID);
    let files = fileInput.files;
    cascadeStudioWorker.postMessage({
        "type": "loadFiles",
        "payload": files
    });

    // Receive a list of the imported files
    messageHandlers["loadFiles"] = (extFiles) => {
        console.log("Storing loaded files!");
        //console.log(extFiles);
        consoleGolden.setState(extFiles);
        
        // Save to localStorage
        saveGeometryToLocalStorage(extFiles);
        
        // Reset the file input value so the same file can be uploaded again
        fileInput.value = '';
    };
}

/** This function clears all Externally Loaded files 
 * from the `externalFiles` dict. */
function clearExternalFiles() {
    cascadeStudioWorker.postMessage({
        "type": "clearExternalFiles"
    });
    consoleGolden.setState({});
    
    // Clear from localStorage
    clearGeometryFromLocalStorage();
    
    // Clear the viewport by removing the main object
    if (threejsViewport && threejsViewport.mainObject) {
        threejsViewport.environment.scene.remove(threejsViewport.mainObject);
        threejsViewport.mainObject = null;
        threejsViewport.environment.viewDirty = true;
        
        // Clear engraving overlays
        threejsViewport.clearEngravingOverlays();
    }
    // Reset the file input value so files can be re-uploaded
    const fileInput = document.getElementById('files');
    if (fileInput) {
        fileInput.value = '';
    }
}

/**
 * Save loaded geometry to localStorage
 */
function saveGeometryToLocalStorage(extFiles) {
    try {
        localStorage.setItem('engrav3r_geometry', JSON.stringify(extFiles));
        console.log("✓ Geometry saved to localStorage");
    } catch (e) {
        console.warn("Failed to save geometry to localStorage:", e);
    }
}

/**
 * Load geometry from localStorage
 */
function loadGeometryFromLocalStorage() {
    try {
        const stored = localStorage.getItem('engrav3r_geometry');
        if (stored) {
            console.log("✓ Restoring geometry from localStorage");
            return JSON.parse(stored);
        }
    } catch (e) {
        console.warn("Failed to load geometry from localStorage:", e);
    }
    return null;
}

/**
 * Clear geometry from localStorage
 */
function clearGeometryFromLocalStorage() {
    try {
        localStorage.removeItem('engrav3r_geometry');
        console.log("✓ Geometry removed from localStorage");
    } catch (e) {
        console.warn("Failed to clear geometry from localStorage:", e);
    }
}

/** This function starts the engraving mode, allowing the user to select a planar face */
function startEngravingMode() {
    if (!threejsViewport || !threejsViewport.mainObject) {
        console.log("Please load or generate a 3D model first.");
        return;
    }
    
    // Toggle engraving mode
    if (threejsViewport.engravingMode) {
        // Disable engraving mode
        threejsViewport.engravingMode = false;
        document.getElementById('engravingButton').classList.remove('active');
        
        // Hide instructions and restore cursor
        const instructions = document.getElementById('engravingInstructions');
        if (instructions) instructions.classList.remove('visible');
        const viewport = threejsViewport.goldenContainer.getElement().get(0);
        viewport.classList.remove('engraving-cursor');
        
        console.log("Engraving mode disabled.");
    } else {
        // Enable engraving mode
        threejsViewport.engravingMode = true;
        document.getElementById('engravingButton').classList.add('active');
        
        // Show instructions and change cursor
        const instructions = document.getElementById('engravingInstructions');
        if (instructions) instructions.classList.add('visible');
        const viewport = threejsViewport.goldenContainer.getElement().get(0);
        viewport.classList.add('engraving-cursor');
        
        console.log("Engraving mode enabled. Click on a planar face to select it.");
    }
}

/** This decodes a base64 and zipped string to the original version of that string */
function decode(string) { return RawDeflate.inflate(window.atob(decodeURIComponent(string))); }
/** This function encodes a string to a base64 and zipped version of that string */
function encode(string) { return encodeURIComponent(window.btoa(RawDeflate.deflate(string))); }

/** This function returns true if item is indexable like an array. */
function isArrayLike(item) {
    return (
        Array.isArray(item) || 
        (!!item &&
          typeof item === "object" &&
          item.hasOwnProperty("length") && 
          typeof item.length === "number" && 
          item.length > 0 && 
          (item.length - 1) in item
        )
    );
}

/** Open the engraving dialog */
function openEngravingDialog() {
    const dialog = document.getElementById('engravingDialog');
    if (dialog) {
        dialog.style.display = 'block';
        // Ensure controls are hidden initially
        const controls = document.getElementById('engravingControls');
        if (controls) controls.style.display = 'none';
        // Disable begin button
        const beginBtn = document.getElementById('beginEngravingBtn');
        if (beginBtn) beginBtn.disabled = true;
    }
}

/** Close the engraving dialog */
function closeEngravingDialog() {
    const dialog = document.getElementById('engravingDialog');
    if (dialog) {
        dialog.style.display = 'none';
        // Clear any uploaded image
        const imagePreview = document.getElementById('imagePreview');
        const previewImg = document.getElementById('previewImg');
        const uploadBox = document.getElementById('uploadBox');
        
        if (uploadBox) uploadBox.style.display = 'block'; // Show upload box again
        if (imagePreview) imagePreview.style.display = 'none';
        if (previewImg) previewImg.src = '';
        // Reset file input
        const fileInput = document.getElementById('engravingImageInput');
        if (fileInput) fileInput.value = '';
        // Hide controls
        const controls = document.getElementById('engravingControls');
        if (controls) controls.style.display = 'none';
        // Clear engraving overlays
        if (threejsViewport) {
            threejsViewport.clearEngravingOverlays();
        }
    }
}

/** Handle engraving image upload */
function handleEngravingImageUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    
    // Validate file type
    const validTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/svg+xml'];
    if (!validTypes.includes(file.type)) {
        console.log('Please select a valid image file (PNG, JPG, or SVG).');
        return;
    }
    
    // Read the file
    const reader = new FileReader();
    reader.onload = function(e) {
        const imageData = e.target.result;
        const isSVG = file.type === 'image/svg+xml';
        
        if (isSVG) {
            // Rasterize SVG to PNG using canvas
            rasterizeSVG(imageData, function(rasterizedData, pixelData, width, height) {
                processEngravingImage(rasterizedData, pixelData, width, height);
            });
        } else {
            // For raster images, load and extract pixel data
            loadImagePixelData(imageData, function(rasterizedData, pixelData, width, height) {
                processEngravingImage(rasterizedData, pixelData, width, height);
            });
        }
    };
    reader.readAsDataURL(file);
}

/** Rasterize SVG to PNG using canvas */
function rasterizeSVG(svgDataUrl, callback) {
    const img = new Image();
    img.onload = function() {
        // Create canvas with appropriate size (scale up for detail)
        const scale = 2; // 2x resolution for better detail
        const width = img.width * scale || 512;
        const height = img.height * scale || 512;
        
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        
        // Fill with white background (for proper heightmap)
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, width, height);
        
        // Draw the SVG
        ctx.drawImage(img, 0, 0, width, height);
        
        // Get pixel data for heightmap
        const imageData = ctx.getImageData(0, 0, width, height);
        const pixelData = imageData.data;
        
        // Convert to PNG data URL
        const pngDataUrl = canvas.toDataURL('image/png');
        
        console.log('SVG rasterized to', width, 'x', height, 'pixels');
        callback(pngDataUrl, pixelData, width, height);
    };
    img.onerror = function() {
        console.error('Failed to load SVG for rasterization');
    };
    img.src = svgDataUrl;
}

/** Load raster image and extract pixel data */
function loadImagePixelData(imageDataUrl, callback) {
    const img = new Image();
    img.onload = function() {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        
        // Draw the image
        ctx.drawImage(img, 0, 0);
        
        // Get pixel data for heightmap
        const imageData = ctx.getImageData(0, 0, img.width, img.height);
        const pixelData = imageData.data;
        
        console.log('Image loaded:', img.width, 'x', img.height, 'pixels');
        callback(imageDataUrl, pixelData, img.width, img.height);
    };
    img.onerror = function() {
        console.error('Failed to load image');
    };
    img.src = imageDataUrl;
}

/** Process the engraving image (common path for both SVG and raster) */
function processEngravingImage(imageDataUrl, pixelData, width, height) {
    const imagePreview = document.getElementById('imagePreview');
    const previewImg = document.getElementById('previewImg');
    const uploadBox = document.getElementById('uploadBox');
    
    if (previewImg) {
        previewImg.src = imageDataUrl;
        // Store the image data for later use
        threejsViewport.engravingImageData = imageDataUrl;
        // Store pixel data and dimensions for heightmap
        threejsViewport.engravingPixelData = pixelData;
        threejsViewport.engravingImageWidth = width;
        threejsViewport.engravingImageHeight = height;
    }
    
    // Hide upload box and show preview
    if (uploadBox) uploadBox.style.display = 'none';
    if (imagePreview) imagePreview.style.display = 'block';
    
    // Show the controls section
    const controls = document.getElementById('engravingControls');
    if (controls) {
        controls.style.display = 'block';
    }
    
    // Enable engrave button
    const engraveBtn = document.getElementById('engraveBtn');
    if (engraveBtn) engraveBtn.disabled = false;
    
    console.log('Image processed successfully. Adjust parameters and apply engraving.');
    
    // Update the preview immediately after upload
    updateEngravingPreview();
}

/** Sync control values */
function syncControl(param, value) {
    const valueId = param + 'Value';
    const input = document.getElementById(valueId);
    
    if (input) {
        input.value = value;
    }
}

/** Update engraving preview */
function updateEngravingPreview() {
    if (!threejsViewport || !threejsViewport.engravingImageData || threejsViewport.engravingSelectedFaceIndex === -1) {
        return;
    }
    
    // Get current parameter values
    const scale = parseFloat(document.getElementById('scaleValue').value) / 100;
    const posX = parseFloat(document.getElementById('posXValue').value);
    const posY = parseFloat(document.getElementById('posYValue').value);
    const rotation = parseFloat(document.getElementById('rotationValue').value);
    const invert = document.getElementById('invertImage').checked;
    
    // Update the engraving overlay
    threejsViewport.updateEngravingImageOverlay(scale, posX, posY, rotation, invert);
}

/** Update engraving extrusion depth */
function updateEngravingExtrusion() {
    if (!threejsViewport || !threejsViewport.engravingImageOverlay) {
        return;
    }
    
    const depth = parseFloat(document.getElementById('depthValue').value) || 2;
    
    // Update the extrusion solid preview
    threejsViewport.updateEngravingExtrusion(depth);
}

/** Perform the engraving operation (boolean cut) */
function performEngraving() {
    console.log('=== performEngraving START ===');
    
    if (!threejsViewport || !threejsViewport.engravingImageData || threejsViewport.engravingSelectedFaceIndex === -1) {
        console.log('No image or face selected for engraving.');
        return;
    }
    
    const depth = parseFloat(document.getElementById('depthValue').value) || 2;
    
    console.log('Performing engraving with depth:', depth);
    
    // Show progress indicator
    const engraveBtn = document.getElementById('engraveBtn');
    if (engraveBtn) {
        engraveBtn.disabled = true;
        engraveBtn.textContent = '⏳ Engraving...';
    }
    
    // Get the extrusion mesh data from the viewport
    const extrusionData = threejsViewport.getEngravingExtrusionData(depth);
    
    if (!extrusionData) {
        console.error('Failed to get extrusion data');
        if (engraveBtn) {
            engraveBtn.disabled = false;
            engraveBtn.textContent = '✂️ Engrave';
        }
        return;
    }
    
    console.log('Sending engraving data to worker:', extrusionData);
    
    // Send to CAD worker for boolean operation
    cascadeStudioWorker.postMessage({
        type: 'performEngraving',
        payload: extrusionData
    });
    
    console.log('=== performEngraving END ===');
}

/** Handle engraving result from CAD worker */
messageHandlers["engravingComplete"] = function(payload) {
    console.log('Engraving complete:', payload);
    
    const engraveBtn = document.getElementById('engraveBtn');
    
    if (payload.success) {
        // Close the dialog
        closeEngravingDialog();
        
        // The CAD worker will have already updated the shape and re-rendered
        console.log('Engraving applied successfully!');
    } else {
        console.error('Engraving failed:', payload.error);
        alert('Engraving failed: ' + payload.error);
    }
    
    if (engraveBtn) {
        engraveBtn.disabled = false;
        engraveBtn.textContent = '✂️ Engrave';
    }
};

/** Begin the engraving process - move to depth preview */
function beginEngraving() {
    if (!threejsViewport || !threejsViewport.engravingImageData || threejsViewport.engravingSelectedFaceIndex === -1) {
        console.log('No image or face selected for engraving.');
        return;
    }
    
    // Close the first dialog
    const firstDialog = document.getElementById('engravingDialog');
    if (firstDialog) firstDialog.style.display = 'none';
    
    // Open depth preview dialog
    openDepthPreviewDialog();
}

/** Open depth preview dialog */
let engravingWorker = null;
let isCalculating = false;

function openDepthPreviewDialog() {
    const dialog = document.getElementById('depthPreviewDialog');
    if (dialog) {
        dialog.style.display = 'block';
        
        // Initialize the worker
        initializeEngravingWorker();
    }
}

/** Close depth preview dialog */
function closeDepthPreviewDialog() {
    const dialog = document.getElementById('depthPreviewDialog');
    if (dialog) {
        dialog.style.display = 'none';
    }
    
    // Clean up worker
    if (engravingWorker) {
        engravingWorker.postMessage({ type: 'clear' });
    }
    
    // Show the image overlay again
    if (threejsViewport && threejsViewport.showEngravingImageOverlay) {
        threejsViewport.showEngravingImageOverlay();
    }
    
    // Reopen the first dialog
    const firstDialog = document.getElementById('engravingDialog');
    if (firstDialog) firstDialog.style.display = 'block';
}

/** Initialize engraving worker */
function initializeEngravingWorker() {
    // Create worker if it doesn't exist
    if (!engravingWorker) {
        engravingWorker = new Worker('js/CADWorker/EngravingWorker.js');
        
        // Set up message handler
        engravingWorker.onmessage = function(e) {
            const { type, success, result, error } = e.data;
            
            switch(type) {
                case 'initialized':
                    if (success) {
                        console.log('Engraving worker initialized');
                        updateCalculationStatus('ready', 'Ready');
                        // Trigger initial depth preview
                        updateDepthPreview();
                    } else {
                        console.error('Failed to initialize worker:', error);
                        updateCalculationStatus('error', 'Initialization failed');
                    }
                    break;
                    
                case 'depthCalculated':
                    isCalculating = false;
                    if (success) {
                        console.log('Depth calculated successfully:', result);
                        updateCalculationStatus('ready', 'Ready');
                        // Apply the depth preview to the viewport
                        applyDepthPreviewToViewport(result);
                    } else {
                        console.error('Depth calculation failed:', error);
                        updateCalculationStatus('error', 'Calculation failed');
                    }
                    break;
                    
                case 'cleared':
                    console.log('Worker cache cleared');
                    break;
            }
        };
    }
    
    // Load the image in the main thread and convert to pixel data
    updateCalculationStatus('calculating', 'Loading image...');
    
    const img = new Image();
    img.onload = function() {
        // Create canvas to process image
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        
        const imgData = ctx.getImageData(0, 0, img.width, img.height);
        
        // Get current engraving parameters
        const scale = parseFloat(document.getElementById('scaleValue').value) / 100;
        const posX = parseFloat(document.getElementById('posXValue').value);
        const posY = parseFloat(document.getElementById('posYValue').value);
        const rotation = parseFloat(document.getElementById('rotationValue').value);
        const invert = document.getElementById('invertImage').checked;
        
        // Send pixel data to worker
        engravingWorker.postMessage({
            type: 'initialize',
            data: {
                imageWidth: img.width,
                imageHeight: img.height,
                imagePixels: imgData.data,
                faceData: {
                    vertices: threejsViewport.engravingFaceData.vertices.map(v => ({x: v.x, y: v.y, z: v.z})),
                    center: {
                        x: threejsViewport.engravingFaceData.center.x,
                        y: threejsViewport.engravingFaceData.center.y,
                        z: threejsViewport.engravingFaceData.center.z
                    },
                    normal: {
                        x: threejsViewport.engravingFaceData.normal.x,
                        y: threejsViewport.engravingFaceData.normal.y,
                        z: threejsViewport.engravingFaceData.normal.z
                    },
                    tangent: {
                        x: threejsViewport.engravingImageOverlay.userData.tangent.x,
                        y: threejsViewport.engravingImageOverlay.userData.tangent.y,
                        z: threejsViewport.engravingImageOverlay.userData.tangent.z
                    },
                    bitangent: {
                        x: threejsViewport.engravingImageOverlay.userData.bitangent.x,
                        y: threejsViewport.engravingImageOverlay.userData.bitangent.y,
                        z: threejsViewport.engravingImageOverlay.userData.bitangent.z
                    },
                    tangentWidth: threejsViewport.engravingImageOverlay.userData.tangentWidth,
                    bitangentHeight: threejsViewport.engravingImageOverlay.userData.bitangentHeight
                },
                scale: scale,
                posX: posX,
                posY: posY,
                rotation: rotation,
                invert: invert
            }
        });
    };
    
    img.onerror = function() {
        console.error('Failed to load image');
        updateCalculationStatus('error', 'Failed to load image');
    };
    
    img.src = threejsViewport.engravingImageData;
}

/** Update depth preview */
function updateDepthPreview() {
    if (!engravingWorker || isCalculating) {
        console.log('Cannot update depth preview:', { hasWorker: !!engravingWorker, isCalculating });
        return;
    }
    
    const depthInput = document.getElementById('engravingDepth');
    const depth = depthInput ? parseFloat(depthInput.value) : 1.0;
    
    console.log('Requesting depth calculation with depth:', depth);
    
    isCalculating = true;
    updateCalculationStatus('calculating', 'Calculating...');
    
    engravingWorker.postMessage({
        type: 'calculateDepth',
        data: { depth: depth }
    });
}

/** Update calculation status indicator */
function updateCalculationStatus(state, text) {
    const indicator = document.getElementById('statusIndicator');
    const statusText = document.getElementById('statusText');
    
    if (indicator) {
        indicator.className = 'status-indicator';
        if (state === 'calculating') {
            indicator.classList.add('calculating');
        } else if (state === 'error') {
            indicator.classList.add('error');
        }
    }
    
    if (statusText) {
        statusText.textContent = text;
    }
}

/** Apply depth preview to viewport */
function applyDepthPreviewToViewport(result) {
    console.log('Applying depth preview to viewport:', result);
    if (!threejsViewport) return;
    
    // Update the viewport with the depth preview
    threejsViewport.updateEngravingDepthPreview(result);
}

/** Finalize and apply the engraving */
function finalizeEngraving() {
    if (!threejsViewport || !threejsViewport.engravingImageData || threejsViewport.engravingSelectedFaceIndex === -1) {
        console.log('No image or face selected for engraving.');
        return;
    }
    
    const depth = parseFloat(document.getElementById('engravingDepth').value);
    
    console.log('Finalizing engraving with depth:', depth);
    
    // TODO: Implement actual geometry modification and export
    
    // Close dialogs
    closeDepthPreviewDialog();
    closeEngravingDialog();
    
    // Clean up worker
    if (engravingWorker) {
        engravingWorker.terminate();
        engravingWorker = null;
    }
}

