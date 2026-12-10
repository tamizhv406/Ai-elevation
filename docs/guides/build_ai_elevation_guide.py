"""Build the English, beginner-friendly AI Elevation Studio user guide."""
from __future__ import annotations

from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)


OUTPUT = Path(__file__).resolve().parent / "AI_ELEVATION_BEGINNER_GUIDE.pdf"

INK = colors.HexColor("#222D3D")
BRONZE = colors.HexColor("#A67C52")
PAPER = colors.HexColor("#FAFAF8")
MIST = colors.HexColor("#F2F3F5")
GREEN = colors.HexColor("#3F7D58")
AMBER = colors.HexColor("#8A5C18")


# Every lesson page has one small task, an expected result, and a recovery tip.
PAGES = [
    ("Start here: what this studio does", "Turn a real building reference into editable facade ideas.", [
        "You will make a project, add plans/photos/a model, check the building measurements, generate concepts, then edit one in 3D.",
        "The editable generator is rule-based and geometry-aware. It works without an AI-provider key. Optional photoreal images are a separate service.",
        "Treat every output as a concept for discussion, never a permit or construction drawing.",
    ], "You know the five big stages and which parts are measured versus designed.", "If a screen or button is not available to your account, ask the workspace administrator; do not invent dimensions."),
    ("Before you begin", "Gather the minimum information so the first design is useful.", [
        "Prepare a building name, floor count, approximate front width and depth, plus any customer brief.",
        "Choose at least one clear floor plan, front photo, or supported 3D file. A calibrated plan or confirmed model gives the strongest starting point.",
        "Keep original files private and use only files you are authorized to share.",
    ], "You have a project brief and at least one suitable reference ready.", "A blurry or angled photo can still help, but its measurements are only estimates until reviewed."),
    ("Sign in and understand your role", "Know which controls are available to you.", [
        "Sign in with the account supplied by your designer or administrator.",
        "Designers create projects and edit geometry/designs. Customers review only projects shared with them. Administrators manage the workspace.",
        "If a project or edit control is missing, check that you are in the intended account before asking for access.",
    ], "The app opens the correct workspace and shows role-appropriate navigation.", "A customer account cannot create designer projects; ask the project designer to make changes."),
    ("Read the dashboard", "Find projects and recent activity without changing anything.", [
        "Use Dashboard to see project totals, recent work, and notifications.",
        "Select Projects to search by project name, location, or customer.",
        "Open a project card to reach its Overview, Building inputs, Structure, Elevations, and collaboration sections.",
    ], "You can find the project you need and see its current status.", "If the list looks empty, check your search/status filters and whether the customer shared the project."),
    ("Create a project: first fields", "Create the container for one building.", [
        "Choose New project. Enter a recognizable project name and select the customer if one is already in the list.",
        "Choose the building type and enter the number of floors, including the ground floor.",
        "Use the description for the brief: style preferences, constraints, or what the customer asked to compare.",
    ], "A project is created and the app opens its Building inputs step.", "If a field is rejected, read the message beside that field and correct it before trying again."),
    ("Enter dimensions carefully", "Separate plot size from building size.", [
        "Enter plot width/depth only when known; these describe the site, not the house.",
        "Enter building front width/depth only when you have a reliable measurement. Leave unknown values blank.",
        "Use metres in the form. Never guess a precise number merely to make a warning disappear.",
    ], "The project shows known dimensions and preserves unknown measurements for later review.", "Building dimensions must fit within entered plot dimensions; correct the source measurement if they do not."),
    ("Upload a floor plan", "Give the analyzer a plan it can inspect.", [
        "Open Building inputs and find 2D floor plans.",
        "Select a PDF, JPG, or PNG and choose the matching floor/page options when shown.",
        "Wait for upload and analysis to finish. Open the plan or detection overlay to check what the system found.",
    ], "The file appears in the list with an analysis state and, when available, a detection overlay.", "If the plan is a multi-page PDF, use the page selector; keep the front edge/orientation correct."),
    ("Upload facade photographs", "Add views that explain the building exterior.", [
        "Choose Building photographs and set the view to Front, Rear, Left-side, or Right-side before uploading.",
        "Prefer a sharp image with the entire facade visible and minimal perspective tilt.",
        "Wait for analysis. Upload another side if it helps describe massing or openings.",
    ], "Each photo is listed with its view direction and analysis result.", "An oblique photo may shift apparent window positions; do not treat photo proportions as confirmed metres."),
    ("Upload a supported 3D model", "Use a model for strong overall dimensions.", [
        "Choose 3D / CAD models and upload GLB, glTF, OBJ, or STL.",
        "Wait for analysis, then select Preview 3D model to inspect the imported bounding box.",
        "Confirm the correct units and orientation when reviewing the measurements.",
    ], "The model preview and bounding dimensions are shown for designer review.", "DWG/IFC/SKP/RVT and other unsupported CAD files need conversion to a listed format first."),
    ("Wait for analysis to finish", "Know when a file is ready for review.", [
        "Look for the Analysed status on each uploaded reference.",
        "If a file says Analysing, wait for the worker to finish before drawing conclusions.",
        "If a file says Analysis failed, read the error and fix the source/format rather than continuing as if it succeeded.",
    ], "Every useful input has an explicit status; failures remain visible.", "Retry analysis after correcting orientation, page selection, or the source file."),
    ("Read a detection overlay", "Compare machine suggestions with the actual drawing.", [
        "Open Show detection overlay on a floor plan or photo.",
        "Compare the detected boundary and opening marks with the original image, not just with each other.",
        "Use Edit Footprint, Verify Openings, or calibration tools to correct the draft where supported.",
    ], "You can identify which lines are automated suggestions and which are confirmed structure.", "An overlay is a review aid; it is not proof that every wall or window was detected."),
    ("Calibrate a floor plan", "Connect drawing distances to real measurements.", [
        "Open Calibrate Floor Plan from the analysed plan.",
        "Choose two clear points whose real distance you know; enter that real distance and its unit.",
        "Check the resulting width/depth and compare them with trusted project measurements.",
    ], "The plan shows a calibrated scale and the resulting dimensions for review.", "If the points are not on the same known dimension line, cancel and choose clearer points."),
    ("Review the building footprint", "Check the outline before styling the facade.", [
        "Open Edit Footprint or Review Building Footprint.",
        "Inspect each corner and wall segment; use the available move/add/delete tools to match the source.",
        "Keep the original plan visible while editing, and use undo/reset if the outline becomes less accurate.",
    ], "The outline matches the supported footprint instead of an accidental crop or annotation.", "Highly irregular plans may exceed the current model; flag the limitation rather than flattening it silently."),
    ("Verify doors and windows", "Protect the openings that must remain clear.", [
        "Open Verify Openings and compare each suggested door/window with the source.",
        "Correct its floor, position, width, sill, and height where the measurements are known.",
        "Do not remove a real opening merely because it makes a facade composition harder.",
    ], "The review model shows the correct openings before you confirm the structure.", "If a photo and plan disagree, pause and ask which source is authoritative."),
    ("Understand measurement sources", "Know what a value means before approving it.", [
        "Measured or user-confirmed values came from a trusted measurement or explicit designer review.",
        "Model-import values came from the uploaded 3D model. Inferred values are estimates and need extra care.",
        "Read the provenance/source column beside each value; do not treat every number as equally certain.",
    ], "You can distinguish a measured fact from an automated estimate.", "If a critical dimension is inferred, obtain a measurement or have the designer confirm it."),
    ("Resolve conflicting sources", "Choose the best evidence instead of averaging guesses.", [
        "When plan, photo, model, and project form disagree, open each source and compare its evidence.",
        "Check unit assumptions, model orientation, plan calibration, and photo perspective.",
        "Record the chosen source and why it is trusted before confirming the geometry.",
    ], "The structure has one deliberate, explainable set of dimensions.", "Never let a fresh analysis silently overwrite a previously confirmed structure."),
    ("Confirm the structure", "Lock the building geometry used by every design.", [
        "Review front width, depth, floor heights, roof, openings, balconies, and any visible warnings.",
        "Mark the required measurements as confirmed only when you have checked their sources.",
        "Choose Confirm structure and add a short note describing what you verified.",
    ], "A confirmed, versioned structure becomes the stable base for elevation concepts.", "If confirmation is blocked, follow the missing-measurement message; do not bypass the gate."),
    ("What confirmation does not mean", "Avoid treating a visual model as a survey.", [
        "Confirmation means the designer approved the inputs represented in this app.",
        "It does not prove hidden construction, structural capacity, legal setbacks, or site conditions.",
        "Keep engineering, code, and construction approvals with the qualified professionals responsible for them.",
    ], "The structure can safely guide concept work without being misrepresented as a permit set.", "For construction, obtain independent measured and stamped documents."),
    ("Open the Elevations gallery", "Find concept generation and existing designs.", [
        "Choose Elevations in the project sections.",
        "Check the structure banner at the top. A warning means the model is preliminary or needs review.",
        "Use All, Favourites, Shared, and Approved tabs to organize the designs already created.",
    ], "The gallery shows only designs belonging to this project and their current status.", "Resolve an outdated-structure warning before sharing a design as current."),
    ("Understand the 512 recipe library", "Know what the recipe count represents.", [
        "The library contains 512 stable combinations of style, design language, material palette, facade treatment, balcony, budget, and lighting.",
        "A recipe is a set of design instructions, not a saved photoreal image or a separate trained AI model.",
        "The generator chooses recipes that fit your building and user preferences; restrictive geometry can leave fewer choices.",
    ], "You know why the library can offer broad options without rendering 512 images at once.", "The app must report a shortfall honestly rather than repeating or claiming invalid options."),
    ("Choose a small first batch", "Start with a manageable set you can actually compare.", [
        "Select Generate concepts after the structure is confirmed.",
        "Choose a modest count such as three or six first; the app currently accepts 1–12 in one batch.",
        "Pick more styles only when you want a broad comparison, and keep the customer brief in mind.",
    ], "A generation request is queued with a clear number and selected styles.", "Do not expect one click to create 500 saved renders; the library is explored in small batches."),
    ("Pick architectural styles", "Use the style names as starting directions.", [
        "Select the styles that match the brief: for example Modern, Minimalist, Tropical, or Traditional Indian.",
        "If unsure, compare two contrasting styles before selecting many.",
        "Styles influence palettes and treatments; they do not replace opening checks or professional review.",
    ], "The modal shows exactly which styles will be used in the next batch.", "Change the selected styles and run another batch if the first direction is not useful."),
    ("Set budget and balcony preferences", "Make concepts reflect practical priorities.", [
        "Choose a budget category only when it represents a real preference; otherwise leave Style default.",
        "Choose a balcony treatment such as glass, metal, solid, or jaali when the building has a balcony.",
        "Do not assume a material's listed tier is a final contractor quote.",
    ], "The generated set reflects the selected budget and railing direction where applicable.", "Prices, availability, and local performance still need supplier/architect confirmation."),
    ("Choose facade treatment and lighting", "Control the most visible design features.", [
        "Choose one main facade treatment such as fins, louvers, cladding, frames, jaali, or minimal.",
        "Select whether facade uplights should be on, off, or left to the style.",
        "Prefer one or two clear constraints over a long list of conflicting wishes.",
    ], "The request describes a coherent facade direction rather than random decorations.", "A treatment may be skipped if it cannot fit safely on this particular facade."),
    ("Choose materials and colours", "Create a palette that works as a group.", [
        "Open Preferred materials & colours in the generation dialog.",
        "Select a main wall finish, a secondary finish, and one accent; keep window frames legible against the wall.",
        "Use the live 3D result to judge the combination in daylight, not just by colour names.",
    ], "Material swatches and the 3D concept reflect the selected zones.", "If a material is unavailable or inactive, select another listed finish."),
    ("Add short design notes", "Tell the generator what matters most.", [
        "Use Design notes for concise preferences such as warm stone, privacy screens, or low-maintenance finishes.",
        "Mention what to avoid if it is important, such as a dark facade or excessive projections.",
        "Keep notes factual and customer-approved; notes do not override structural safety checks.",
    ], "Your request carries a short, readable brief alongside the selected controls.", "If the output misses a note, adjust supported controls directly rather than assuming free-text was obeyed."),
    ("Wait for generation", "Let the background job finish before leaving.", [
        "The dialog reports whether the job is queued or generating and shows progress.",
        "The worker places elements around the confirmed openings and verifies each design.",
        "Keep the browser open until a completion or error message appears.",
    ], "The gallery refreshes after the job completes and shows the actual number created.", "On a failure, read the error and retry only after correcting the cause."),
    ("Read the generated design card", "Understand what each option contains.", [
        "Review the concept title, style, version, budget, element count, and material swatches.",
        "Check Structure compatible, Older structure, or Needs review badges before comparing.",
        "Open Edit in 3D to inspect the actual parametric model.",
    ], "You can distinguish a current compatible design from an older or review-needed one.", "A thumbnail or concept image can hide details; inspect the full 3D model before sharing."),
    ("Why duplicates are skipped", "Trust the count, not a padded promise.", [
        "The generator compares visible design properties and excludes exact matches already saved in this project.",
        "It also rejects overly similar siblings within the requested batch.",
        "If fewer unique designs remain, the app reports the actual count and explains the shortfall.",
    ], "The project does not receive fake extra cards just to reach the requested number.", "Change styles or preferences to explore other recipes; do not lower safety checks."),
    ("Compare designs side by side", "Spot the differences that matter.", [
        "Select Compare on at least two design cards, then choose Compare.",
        "Look at massing, openings, proportions, material zones, balcony screens, and roofline.",
        "Keep the structure version and design status visible while discussing preferences.",
    ], "The comparison view gives you a synchronized way to evaluate options.", "Do not pick only by colour; check dimensions and opening clearance too."),
    ("Choose a favourite", "Mark a useful option without deleting the others.", [
        "Select the heart on a design card to add it to Favourites.",
        "Open the Favourites tab to narrow the gallery.",
        "Favourite marks are personal organization aids; they are not customer approval.",
    ], "The favourite is easy to find later and the rest of the designs remain available.", "Select the heart again to remove a favourite."),
    ("Duplicate versus regenerate", "Choose whether to copy or create a new variation.", [
        "Duplicate saves a separate copy of the current design as a starting point.",
        "Regenerate creates another engine-produced version for that elevation while preserving history.",
        "Use Generate concepts in the gallery when you want multiple new recipe-based options.",
    ], "You know which action keeps your current edits and which creates a different version.", "Save important edits as a version before experimenting."),
    ("Share safely with a customer", "Give the customer access only when the project is ready.", [
        "Confirm the correct customer is assigned to the project.",
        "Use Share with customer on the project or Share with customer on a design as appropriate.",
        "Check the Shared status and ask the customer to open their own account.",
    ], "The customer can review only the content deliberately shared with them.", "Do not send source files through an unapproved public link."),
    ("Open the 3D workspace", "Enter editing mode for one selected design.", [
        "Choose Edit in 3D or Open in 3D Studio on the concept card.",
        "Wait for the canvas to load and check the design title/version.",
        "Choose the Front camera first when you are placing facade elements.",
    ], "You see the house model and the available editing tabs.", "If the canvas is blank, retry after checking WebGL/browser support and the page error message."),
    ("Move around the building", "Read the model from more than one direction.", [
        "Drag the empty canvas to rotate the view; use the mouse wheel or trackpad to zoom.",
        "Use Front, Rear, Left, Right, Top, and 3D camera buttons for consistent views.",
        "Use Reset camera if the building moves out of view.",
    ], "The selected camera view is predictable and can be compared with the source photo.", "A perspective image changes apparent size; use dimensions for measurements."),
    ("Find the Elements tab", "Open the library of facade objects.", [
        "Select the Elements tab in the 3D workspace.",
        "Read the Quick start card before placing anything.",
        "Use the facade filter to set a target wall, then search or browse symbol categories.",
    ], "The symbol library and existing facade elements are visible beside the model.", "If you are viewing an old read-only version, return to the current editable version."),
    ("Search architectural symbols", "Find the right shape without scrolling everything.", [
        "Enter a plain word such as arch, screen, planter, light, louvre, or canopy.",
        "Choose a category such as Shading & Screens or Frames & Portals.",
        "Read the symbol hint and default dimensions before adding it.",
    ], "The list narrows to named symbols with their default size and material.", "Clear the search/category filter if the symbol seems missing."),
    ("Click to add a symbol", "Use the simple placement method first.", [
        "Click or tap a symbol card once.",
        "The editor places it near the selected facade and opens its inspector.",
        "Check the location, dimensions, and clearance status before saving.",
    ], "A new symbol appears in the model and in the modular element list.", "On a phone/tablet, tapping is easier than dragging a small card onto the canvas."),
    ("Drag a symbol onto a facade", "Place an object where you want it in the 3D view.", [
        "On desktop, press and hold a symbol card, move it onto the visible facade, then release.",
        "Follow the floating ghost and status label; green/clear means it can be placed, red/blocked means it cannot.",
        "If the target facade is wrong, cancel and choose the correct view/filter before trying again.",
    ], "A valid drop creates a selected object at the indicated facade position.", "Do not release over a door/window when placing an opaque panel."),
    ("Use alignment guides", "Line up objects with useful facade references.", [
        "Move the drag preview slowly near the centreline, wall edges, or another alignment guide.",
        "Pause when the guide appears and compare the preview with nearby windows/floors.",
        "Release only when the ghost status indicates a clear placement.",
    ], "The object aligns cleanly without measuring every screen pixel.", "Use the inspector for exact metre values when visual alignment is not sufficient."),
    ("Understand blocked placements", "Know why an object may not fit.", [
        "Opaque elements cannot cover confirmed windows and doors.",
        "An object can also be too large for the wall or extend outside its facade.",
        "Move to a free wall strip, select a smaller symbol, or choose another facade.",
    ], "The structure stays intact and the unsafe drop is rejected or moved to a safe location.", "Do not disable clearance rules just to make a decoration fit."),
    ("Move an existing element", "Reposition an object with the centre gizmo.", [
        "Select the element in the 3D view or the Modular facade elements list.",
        "Drag the centre/move handle to a new location on the same facade.",
        "Watch the live metre readout and warning colour while moving.",
    ], "The object previews at its new position and can be committed or undone.", "If the object snaps away from an opening, inspect the final coordinates before saving."),
    ("Resize width", "Change an object's left-to-right span.", [
        "Select an element and drag its left or right edge handle.",
        "Keep the opposite edge anchored if you want to expand from one side.",
        "Read the live W × H metre HUD while dragging.",
    ], "The element width updates smoothly and remains within the facade limits.", "If the width stops changing, a wall boundary or minimum size may have been reached."),
    ("Resize height", "Change an object's vertical span.", [
        "Drag the top or bottom handle of the selected object.",
        "The opposite edge stays anchored; the floor/plinth and building height act as limits.",
        "Check that the resized panel still looks intentional beside windows and floor bands.",
    ], "The height readout changes without shifting the anchored edge.", "If it overlaps a window or exceeds the roofline, move it or use a smaller size."),
    ("Resize from a corner", "Change width and height together.", [
        "Drag one of the four corner handles.",
        "Hold Shift to preserve the original width-to-height proportion.",
        "Use Alt while dragging when you intentionally want to disable grid snapping.",
    ], "The live HUD reports the new dimensions and the preview shows the resized object.", "Release Shift/Alt after the drag; these are modifier keys, not saved settings."),
    ("Use numeric dimensions", "Make a precise edit after rough placement.", [
        "Select the element and use its inspector fields for width, height, depth, and position where available.",
        "Enter metres as decimal values, then check the live preview.",
        "Read any field error or overlap status before moving to another control.",
    ], "The 3D object matches the numeric size shown in the inspector.", "If a value is clamped, check the element's minimum size and wall clearance."),
    ("Change a symbol material or colour", "Tune an element without changing the building.", [
        "Select the object and choose a listed material or custom colour in its inspector.",
        "Compare the accent against the main wall and window frame materials.",
        "Use the scene lighting controls to check the finish in more than one mood.",
    ], "Only the selected design element changes; confirmed structure remains untouched.", "A screen colour is a visual approximation, not a guaranteed supplier colour."),
    ("Hide or remove an element", "Clean up a design without damaging the structure.", [
        "Use the eye control in the element list to hide/show a decoration.",
        "Use Delete only when you want that element removed from the current design.",
        "Check the model and list after removal.",
    ], "The element is hidden or removed while walls, doors, and windows remain unchanged.", "Use Undo immediately if you removed the wrong item."),
    ("Undo and redo", "Recover from a change safely.", [
        "Choose Undo or press Ctrl+Z after a committed edit.",
        "Choose Redo or press Ctrl+Shift+Z to restore the edit.",
        "Do not assume an unsaved change is permanent; check the current version indicator.",
    ], "The object returns to the previous dimensions/position, or the edit is restored.", "If keyboard shortcuts are captured by a text field, click the canvas first."),
    ("Save a design version", "Keep a named checkpoint before a new experiment.", [
        "Choose Save version after a meaningful set of edits.",
        "Write a short summary such as 'Added teak screen and moved entry light'.",
        "Confirm the save and note the new version number.",
    ], "The version history contains a durable checkpoint of your design.", "A preview alone is not a saved version; wait for the success message."),
    ("Restore an older version", "Return to a known design without deleting history.", [
        "Open Versions and review the date and change summary.",
        "Choose Restore on the version you want to revisit.",
        "Verify the current design and save a new version if you continue editing.",
    ], "The selected earlier design becomes the current working version while history remains.", "Restore is not the same as deleting later versions; review the confirmation UI."),
    ("Check structural warnings", "Fix the cause, not just the warning colour.", [
        "Read any overlap or review badge on the object and in the gallery.",
        "Select the flagged element, inspect its opening clearance, size, and facade bounds.",
        "Move/resize the element or return to Structure if the underlying geometry is wrong.",
    ], "The design passes client and server validation before it can be saved.", "Never cover an opening to make a concept appear more symmetrical."),
    ("Turn on night lighting", "Review the facade when exterior lights are active.", [
        "Open Lighting in the workspace controls.",
        "Toggle the night view and compare the light positions with entries and paths.",
        "Reset lighting when finished if you changed several settings.",
    ], "The model displays an alternate lighting mood for discussion.", "The visual lighting preview is not an electrical plan."),
    ("Request a photoreal concept preview", "Use optional image AI only after saving a good model view.", [
        "Save the current 3D snapshot/version when the geometry and materials are ready.",
        "Choose the concept-render action if available and read the AI status first.",
        "Submit only if the workspace reports that a provider is configured and the request is within quota.",
    ], "A separate illustrative image is created only after the external provider succeeds.", "If unavailable, continue with the editable 3D renderer; never substitute a fake AI image."),
    ("Understand photoreal AI limits", "Keep the editable design as the source of truth.", [
        "The AI image provider restyles a saved screenshot; it does not produce editable 3D geometry.",
        "It may alter fine details or apparent dimensions even when the structure is guided.",
        "Keep the image labelled as an illustrative AI concept preview.",
    ], "The customer can tell the difference between a verified parametric model and an illustrative render.", "Do not use the generated image to set construction dimensions."),
    ("Export a PNG", "Save a still image for a quick review.", [
        "Choose a clear camera view and wait for the model to finish rendering.",
        "Select Export image and choose where the browser saves the PNG.",
        "Open the file once to check framing, labels, and image quality.",
    ], "A PNG shows the selected view and current saved/preview state.", "If the image is blank, choose a standard camera view and export again."),
    ("Export a project PDF", "Create a customer-facing design presentation.", [
        "Return to the project or gallery and choose Export PDF.",
        "Select the design options you want included if the UI offers a selection.",
        "Open the downloaded PDF and inspect measurements, materials, snapshots, and disclaimer.",
    ], "A project presentation summarizes selected designs; it is separate from this 50+ page user guide.", "The presentation is marked concept-only and is not for construction."),
    ("Invite customer feedback", "Collect a decision without losing design history.", [
        "Share the project/design with the assigned customer.",
        "Ask them to open a concept, leave a comment or modification request, and state what they prefer.",
        "Review notifications and respond in the project discussion.",
    ], "The feedback is attached to the shared project/design and available to the designer.", "Never treat a favourite or comment as formal approval unless the approval action is recorded."),
    ("Record approval", "Make the final concept choice explicit.", [
        "The customer opens the design option and chooses its approval/rejection/request-change action.",
        "Read the note and verify the decision is attached to the expected design version.",
        "The designer checks the project status and communicates next professional steps.",
    ], "A recorded decision appears in project history and status.", "Approval of a concept is not approval for construction."),
    ("If the structure cannot be confirmed", "Find missing facts before designing.", [
        "Read the missing measurement list and locate the matching source.",
        "Measure the building or review the uploaded model/plan with the responsible designer.",
        "Save a corrected draft and repeat the confirmation checks.",
    ], "The app has enough verified geometry to protect facade proportions.", "Do not generate final concepts from guessed floor height or uncalibrated widths."),
    ("If generation returns fewer options", "Use the shortfall as useful information.", [
        "Read the actual generated count and shortfall message.",
        "Try another style, palette, balcony option, or facade treatment while keeping important requirements.",
        "Inspect existing project concepts before generating again; exact repeats are excluded.",
    ], "You get only the new valid designs that could be made; no duplicate cards are added.", "A narrow facade with fixed preferences can have fewer safe compositions."),
    ("If a symbol will not drop", "Diagnose the target before repeated dragging.", [
        "Switch to the intended Front/Rear/Left/Right camera and confirm the target facade filter.",
        "Try clicking the symbol to add it, then use the inspector to set position.",
        "If it is blocked, select a smaller symbol or a free wall strip.",
    ], "The selected element appears only where its clearance checks pass.", "Do not repeatedly drop an opaque element on a confirmed window."),
    ("If resizing looks wrong", "Recover without losing the design.", [
        "Release the pointer and check the live width/height fields.",
        "Press Undo once if the result is not acceptable.",
        "Retry from the correct edge/corner handle, watching the metre HUD and warning state.",
    ], "The object returns to a known valid size or lands at a deliberate new size.", "Use one drag at a time; a new drag starts from the committed baseline."),
    ("If an upload fails", "Fix the input instead of bypassing validation.", [
        "Read the file-type/size/error message and confirm the extension is supported for that input kind.",
        "Try a clear JPG/PNG, a PDF plan, or an exported GLB/glTF/OBJ/STL as appropriate.",
        "Re-upload and wait for an explicit Analysed state.",
    ], "The input list shows a successful upload and analysis, or a clear error you can act on.", "Do not rename an unsupported file extension and assume the format changed."),
    ("Keep quotas and requests predictable", "Generate in small batches and read account limits.", [
        "Check the usage indicator in the workspace sidebar before a large exploration.",
        "Use 1–12 concepts per request and record what styles/preferences you tried.",
        "Ask an administrator about plan limits if the app blocks a new generation.",
    ], "You avoid surprise job failures and can explain which request produced each design.", "The recipe count is not a promise of 512 simultaneous saved renders."),
    ("Use the editor on a phone/tablet", "Choose touch-friendly controls.", [
        "Open the Elements tab and tap a symbol card to add it; precise 3D dragging is easier with a mouse.",
        "Use the inspector's numeric fields when handles are hard to target.",
        "Rotate to a clear facade view and save after each important edit.",
    ], "The same design remains editable, with tap and form-field alternatives to tiny drags.", "Avoid making precise structural measurements on a small touch screen."),
    ("A complete beginner workflow", "Run one small project from start to finish.", [
        "Create a project, add a reference, review openings and measurements, then confirm the structure.",
        "Generate three concepts, compare them, and open the preferred one in the 3D workspace.",
        "Drag a symbol, resize it, undo once, redo, save a version, and export a review image.",
    ], "You can explain each stage and identify where the output came from.", "If you cannot verify a measurement, stop at draft status and ask for help."),
    ("Before sharing checklist", "Catch common mistakes before a customer sees the work.", [
        "Confirm the design uses the latest structure version and has no unresolved opening conflicts.",
        "Check names, materials, camera view, customer access, and any inferred-dimension warnings.",
        "Include only options the customer is allowed to see and add a clear concept-only disclaimer.",
    ], "The shared set is understandable, current, and correctly labelled.", "Revoke access if the wrong project or customer was shared."),
    ("Glossary: building and measurements", "Understand the words used on review screens.", [
        "Facade means one exterior side of the building. Front width is measured along the front facade; depth runs from front to rear.",
        "Opening means a door/window gap. Footprint is the building outline on the ground.",
        "Provenance describes where a measurement came from: measured, model-imported, inferred, or user-confirmed.",
    ], "You can read structure summaries without mixing up site and building measurements.", "Ask the designer when a drawing uses a different orientation convention."),
    ("Glossary: designs and editor", "Understand recipe and editing words.", [
        "A recipe is a repeatable combination of design settings. A concept is one generated facade option.",
        "A symbol/element is a movable facade object such as a screen, planter, canopy, light, or portal.",
        "A version is a saved checkpoint; a snapshot is an image of the 3D view.",
    ], "You can distinguish a reusable design recipe from a saved project design.", "Only the saved version is a durable checkpoint."),
    ("Glossary: AI and safety", "Separate assistance from professional approval.", [
        "Rule-based generation places editable elements from known rules and materials; optional image AI makes an illustrative picture.",
        "A confirmed structure is the designer-reviewed geometry in this app, not a structural engineering certificate.",
        "A concept design supports discussion and must not be used as a construction document.",
    ], "You know what the app can and cannot certify.", "For construction, obtain the required measurements, engineering checks, approvals, and stamped drawings."),
    ("Your next small step", "Keep learning one safe action at a time.", [
        "Start with one confirmed building and one small batch.",
        "Practice adding one element, moving it, resizing it, undoing, and saving a version.",
        "Only then explore more recipes, materials, views, and customer feedback.",
    ], "You have a manageable next action instead of needing to learn every control at once.", "When uncertain, stop, read the warning, and ask the responsible designer."),
]


def build_pdf() -> Path:
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    sample = getSampleStyleSheet()
    styles = {
        "cover": ParagraphStyle("GuideCover", parent=sample["Title"], fontName="Helvetica-Bold", fontSize=28, leading=34, textColor=INK, alignment=TA_LEFT, spaceAfter=12),
        "subtitle": ParagraphStyle("GuideSubtitle", parent=sample["BodyText"], fontSize=13, leading=19, textColor=BRONZE, spaceAfter=16),
        "title": ParagraphStyle("GuideTitle", parent=sample["Heading1"], fontName="Helvetica-Bold", fontSize=19, leading=24, textColor=INK, spaceAfter=12),
        "label": ParagraphStyle("GuideLabel", parent=sample["Heading3"], fontName="Helvetica-Bold", fontSize=10, leading=13, textColor=BRONZE, spaceBefore=9, spaceAfter=4),
        "body": ParagraphStyle("GuideBody", parent=sample["BodyText"], fontSize=10, leading=15, textColor=INK, spaceAfter=5),
        "step": ParagraphStyle("GuideStep", parent=sample["BodyText"], fontSize=9.5, leading=14, leftIndent=12, firstLineIndent=-10, textColor=INK, spaceAfter=5),
        "small": ParagraphStyle("GuideSmall", parent=sample["BodyText"], fontSize=8.5, leading=12, textColor=colors.HexColor("#58616E")),
        "contents": ParagraphStyle("GuideContents", parent=sample["BodyText"], fontSize=8.2, leading=10.4, textColor=INK),
    }

    def decorate(canvas, doc):
        canvas.saveState()
        width, height = A4
        canvas.setFillColor(PAPER)
        canvas.rect(0, 0, width, height, stroke=0, fill=1)
        canvas.setFillColor(BRONZE)
        canvas.rect(0, height - 5 * mm, width, 5 * mm, stroke=0, fill=1)
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(colors.HexColor("#68707A"))
        canvas.drawString(16 * mm, 10 * mm, "AI Elevation Studio | Beginner Guide | Concept designs are not for construction")
        canvas.drawRightString(width - 16 * mm, 10 * mm, f"Page {doc.page}")
        canvas.restoreState()

    doc = SimpleDocTemplate(
        str(OUTPUT),
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=17 * mm,
        bottomMargin=18 * mm,
        title="AI Elevation Studio - Beginner's Step-by-Step Guide",
        author="AI Elevation Studio",
    )
    story = [
        Spacer(1, 28 * mm),
        Paragraph("AI Elevation<br/>Studio", styles["cover"]),
        Paragraph("A beginner's step-by-step guide to building references, unique facade recipes, 3D symbols, resizing, saving, and sharing.", styles["subtitle"]),
        Spacer(1, 8 * mm),
        Paragraph("<b>Plain English. One small action at a time.</b>", styles["body"]),
        Spacer(1, 8 * mm),
        Paragraph(
            "This guide describes the existing editable workflow and its limits. The design engine offers a 512-recipe composition library; recipes are not 512 pre-rendered pictures or a promise that every building fits every option.",
            styles["body"],
        ),
        Spacer(1, 8 * mm),
        Paragraph(
            "<b>Safety:</b> Every image in this product is a concept for visualization and discussion. It is not an architect-approved construction document. Verify dimensions and obtain qualified professional approvals before construction.",
            styles["body"],
        ),
        PageBreak(),
        Paragraph("How to use this guide", styles["title"]),
        Paragraph("Each lesson focuses on one small task. Read the goal, follow the numbered actions, then compare your screen with the expected result. If your screen differs, use the recovery tip instead of guessing.", styles["body"]),
        Paragraph("Recommended learning order", styles["label"]),
        Paragraph("1. Create a project and add references.<br/>2. Review and confirm the building structure.<br/>3. Generate a small set of facade concepts.<br/>4. Edit one design with the symbol library and resize handles.<br/>5. Save a version, export, and share only after review.", styles["body"]),
        Paragraph("Words used in this PDF", styles["label"]),
        Paragraph("“Choose” means click or tap the named control. “Expected result” describes what the app should show after the action. “Recovery tip” tells you a safe next step. Your account role and project permissions determine which controls are available.", styles["body"]),
        Paragraph("Contents", styles["label"]),
    ]

    contents_rows = []
    for index, (title, *_rest) in enumerate(PAGES, start=1):
        contents_rows.append([Paragraph(f"{index:02d}", styles["contents"]), Paragraph(title, styles["contents"])])
    contents = Table(contents_rows, colWidths=[12 * mm, 155 * mm], hAlign="LEFT", repeatRows=0)
    contents.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TEXTCOLOR", (0, 0), (0, -1), BRONZE),
        ("LEFTPADDING", (0, 0), (-1, -1), 2),
        ("RIGHTPADDING", (0, 0), (-1, -1), 2),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
    ]))
    story.extend([contents, PageBreak()])

    for index, (title, goal, steps, result, recovery) in enumerate(PAGES, start=1):
        story.append(Paragraph(f"Lesson {index:02d}: {title}", styles["title"]))
        story.append(Paragraph("WHY THIS MATTERS", styles["label"]))
        story.append(Paragraph(goal, styles["body"]))
        story.append(Paragraph("DO THIS", styles["label"]))
        story.extend(Paragraph(f"{step_index}. {step}", styles["step"]) for step_index, step in enumerate(steps, start=1))
        story.append(Spacer(1, 3 * mm))
        result_box = Table(
            [[Paragraph(f"<b>WHAT YOU SHOULD SEE</b><br/>{result}", styles["body"])]],
            colWidths=[170 * mm],
        )
        result_box.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#EDF4EF")),
            ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#A9C6B2")),
            ("LEFTPADDING", (0, 0), (-1, -1), 10),
            ("RIGHTPADDING", (0, 0), (-1, -1), 10),
            ("TOPPADDING", (0, 0), (-1, -1), 8),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ]))
        story.append(result_box)
        story.append(Paragraph("IF IT DOES NOT LOOK RIGHT", styles["label"]))
        story.append(Paragraph(recovery, styles["body"]))
        story.append(Spacer(1, 5 * mm))
        story.append(Paragraph("Small move. Check the result. Save only when it is correct.", styles["small"]))
        if index < len(PAGES):
            story.append(PageBreak())

    doc.build(story, onFirstPage=decorate, onLaterPages=decorate)
    return OUTPUT


if __name__ == "__main__":
    print(build_pdf())
