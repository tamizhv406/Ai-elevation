"""Seed catalogue: material library and subscription plans.

Textures are procedural pattern ids rendered by the 3D clients (no third-party image assets):
none, plaster, stone, stacked_stone, wood, wood_slat, brick, concrete, tile, roof_tile, standing_seam, jaali, marble.
"""
from __future__ import annotations

# code, name, category, hex, roughness, metalness, opacity, texture, texture_scale, cost_tier, description
MATERIALS: list[tuple] = [
    # Exterior paints
    ("paint_warm_white", "Warm White Emulsion", "paint", "#F4F1EA", 0.85, 0, 1, "none", 1, "budget", "Weatherproof acrylic exterior emulsion"),
    ("paint_ivory", "Ivory Emulsion", "paint", "#EFE6D2", 0.85, 0, 1, "none", 1, "budget", "Soft ivory exterior emulsion"),
    ("paint_sand", "Architectural Beige", "paint", "#D8C7AE", 0.85, 0, 1, "none", 1, "budget", "Warm beige exterior paint"),
    ("paint_cool_grey", "Cool Grey", "paint", "#B9BDC2", 0.85, 0, 1, "none", 1, "budget", "Neutral light grey"),
    ("paint_charcoal", "Charcoal", "paint", "#2E3238", 0.8, 0, 1, "none", 1, "budget", "Deep charcoal accent paint"),
    ("paint_terracotta", "Terracotta", "paint", "#B5603F", 0.85, 0, 1, "none", 1, "budget", "Earthy terracotta"),
    ("paint_ochre", "Ochre", "paint", "#C99A45", 0.85, 0, 1, "none", 1, "budget", "Traditional ochre yellow"),
    ("paint_sage", "Sage Green", "paint", "#A3B19B", 0.85, 0, 1, "none", 1, "budget", "Muted sage green"),
    ("paint_slate_blue", "Slate Blue", "paint", "#5B6B7C", 0.85, 0, 1, "none", 1, "budget", "Muted slate blue"),
    # Wall textures
    ("texture_sand_finish", "Sand-Faced Texture", "texture", "#E3D9C6", 0.95, 0, 1, "plaster", 1.5, "standard", "Fine sand-faced textured plaster"),
    ("texture_rustic_plaster", "Rustic Plaster", "texture", "#D9CBB3", 0.97, 0, 1, "plaster", 0.8, "standard", "Hand-trowelled rustic plaster"),
    ("texture_lime_wash", "Lime Wash", "texture", "#ECE4D4", 0.95, 0, 1, "plaster", 1.0, "standard", "Breathable lime wash finish"),
    # Natural stone
    ("stone_sandstone_beige", "Beige Sandstone", "stone", "#CDB48E", 0.9, 0, 1, "stone", 1, "premium", "Dholpur-style beige sandstone"),
    ("stone_jaisalmer_yellow", "Golden Yellow Stone", "stone", "#D6B56E", 0.9, 0, 1, "stone", 1, "premium", "Golden limestone cladding"),
    ("stone_kota_grey", "Grey Limestone", "stone", "#8C9196", 0.8, 0, 1, "stone", 1, "standard", "Kota-style grey limestone"),
    ("stone_granite_black", "Black Granite", "stone", "#26282B", 0.45, 0, 1, "stone", 1.5, "premium", "Flamed black granite"),
    ("stone_slate_stack", "Stacked Slate", "stone", "#5E5F5C", 0.95, 0, 1, "stacked_stone", 1, "premium", "Ledgestone stacked slate panels"),
    ("stone_travertine", "Travertine", "stone", "#D9CDB7", 0.7, 0, 1, "marble", 1, "luxury", "Honed travertine cladding"),
    ("stone_italian_marble", "White Marble", "stone", "#EEEBE6", 0.35, 0, 1, "marble", 1, "luxury", "Polished white marble cladding"),
    # Wood
    ("wood_teak", "Teak", "wood", "#8B5A2B", 0.7, 0, 1, "wood", 1, "premium", "Solid teak wood"),
    ("wood_walnut", "Walnut", "wood", "#5C4033", 0.65, 0, 1, "wood", 1, "luxury", "Dark walnut veneer"),
    ("wood_hpl_oak", "HPL Oak Panel", "wood", "#B48A5E", 0.6, 0, 1, "wood", 1, "standard", "Exterior-grade HPL oak finish"),
    ("wood_hpl_walnut", "HPL Walnut Panel", "wood", "#6E4C3B", 0.55, 0, 1, "wood", 1, "premium", "Weatherproof wood-look exterior panel"),
    ("wood_teak_louvers_h", "Teak Horizontal Louvers", "wood", "#966335", 0.68, 0, 1, "wood_slat", 1, "premium", "Natural teak horizontal architectural louvers"),
    ("wood_walnut_louvers", "Walnut Vertical Louvers", "wood", "#583B2E", 0.65, 0, 1, "wood_slat", 1, "luxury", "Walnut slatted exterior louver profile"),
    # Glass
    ("glass_clear", "Clear Glass", "glass", "#BFD6E0", 0.05, 0.1, 0.35, "none", 1, "standard", "Clear toughened glass"),
    ("glass_tinted_grey", "Grey Tinted Glass", "glass", "#6F7A80", 0.05, 0.2, 0.55, "none", 1, "premium", "Solar-control grey glass"),
    ("glass_frosted", "Frosted Glass", "glass", "#DCE6EB", 0.45, 0.05, 0.72, "plaster", 1, "standard", "Privacy etched frosted architectural glass"),
    ("glass_reflective_blue", "Reflective Blue Glass", "glass", "#4E6B82", 0.03, 0.6, 0.6, "none", 1, "luxury", "Reflective low-E glass"),
    # Metal
    ("metal_black_ms", "Black Powder-Coated Steel", "metal", "#1E1F22", 0.5, 0.6, 1, "none", 1, "standard", "Powder-coated mild steel"),
    ("metal_aluminium_brushed", "Brushed Aluminium", "metal", "#C9CDD2", 0.28, 0.85, 1, "none", 1, "premium", "Architectural brushed aluminium trim"),
    ("metal_bronze_anodised", "Bronze Anodised Aluminium", "metal", "#8C6239", 0.35, 0.8, 1, "none", 1, "luxury", "Anodised aluminium, bronze"),
    ("metal_ss_brushed", "Brushed Stainless Steel", "metal", "#B9BCC0", 0.3, 0.9, 1, "none", 1, "premium", "Brushed SS 304"),
    ("metal_corten", "Corten Steel", "metal", "#8A4B2A", 0.85, 0.4, 1, "none", 1, "premium", "Weathering steel panels"),
    ("metal_decorative_screen", "Laser-Cut Metal Screen", "metal", "#2B2F36", 0.45, 0.75, 1, "jaali", 1, "luxury", "CNC decorative architectural metal screen"),
    ("metal_upvc_white", "White uPVC", "metal", "#F2F2F0", 0.6, 0, 1, "none", 1, "budget", "uPVC window profiles"),
    # Concrete
    ("concrete_exposed", "Exposed Concrete", "concrete", "#9A9A96", 0.9, 0, 1, "concrete", 1, "standard", "Board-formed exposed concrete"),
    ("concrete_white_precast", "White Precast Concrete", "concrete", "#E4E2DD", 0.85, 0, 1, "concrete", 1, "premium", "Smooth white precast panels"),
    # Tiles
    ("tile_ceramic_grey", "Grey Ceramic Tile", "tile", "#9EA2A6", 0.5, 0, 1, "tile", 1, "budget", "Exterior ceramic tiles"),
    ("tile_terracotta_jaali", "Terracotta Jaali", "tile", "#B0603A", 0.9, 0, 1, "jaali", 1, "standard", "Perforated terracotta jaali blocks"),
    # Cladding
    ("cladding_acp_charcoal", "ACP Charcoal", "cladding", "#33373D", 0.4, 0.5, 1, "none", 1, "standard", "Aluminium composite panel"),
    ("cladding_acp_white", "ACP White", "cladding", "#F0F0EE", 0.4, 0.4, 1, "none", 1, "standard", "Aluminium composite panel"),
    ("cladding_wpc_teak", "WPC Teak Slats", "cladding", "#9A6A3E", 0.75, 0, 1, "wood_slat", 1, "standard", "Wood-plastic composite slats"),
    ("cladding_brick_veneer", "Brick Veneer", "cladding", "#A65A3F", 0.9, 0, 1, "brick", 1, "standard", "Thin clay brick cladding"),
    ("panel_fluted_charcoal", "Fluted Wall Panel Charcoal", "cladding", "#363A40", 0.62, 0.1, 1, "standing_seam", 0.6, "premium", "Architectural fluted 3D exterior wall panel"),
    ("panel_fluted_warm_beige", "Fluted Panel Warm Beige", "cladding", "#C9B398", 0.7, 0, 1, "standing_seam", 0.6, "premium", "Grooved decorative exterior panel"),
    ("stone_cladding_ashlar", "Ashlar Cut Stone Cladding", "stone", "#B5ACA0", 0.82, 0, 1, "stone", 1, "premium", "Dressed architectural stone cladding"),
    # Roofing
    ("roof_clay_mangalore", "Clay Roof Tiles", "roofing", "#A2512F", 0.85, 0, 1, "roof_tile", 1, "standard", "Mangalore-pattern clay tiles"),
    ("roof_slate_grey", "Slate Grey Roofing", "roofing", "#4A4F55", 0.8, 0, 1, "roof_tile", 1, "premium", "Slate-look roofing"),
    ("roof_metal_standing_seam", "Standing-Seam Metal", "roofing", "#6B7177", 0.45, 0.7, 1, "standing_seam", 1, "standard", "Standing-seam metal roof"),
    # Expanded Indian exterior materials (idempotent v5 catalog)
    ("roof_terracotta_mangalore_tile", "Mangalore Terracotta Roof Tiles", "roofing", "#B25332", 0.84, 0, 1, "roof_tile", 1.1, "standard", "Traditional interlocking Mangalore terracotta clay roof tiles"),
    ("cladding_wpc_teak_fluted", "Fluted WPC Teak Louver Panel", "cladding", "#A06D3E", 0.72, 0, 1, "wood_slat", 0.85, "standard", "Weatherproof fluted WPC teak exterior louver panel"),
    ("cladding_charcoal_ribbed", "Charcoal Ribbed Cladding", "cladding", "#2B2E33", 0.58, 0.15, 1, "standing_seam", 0.65, "premium", "Architectural matte charcoal ribbed facade cladding"),
    ("stone_flame_granite", "Flame-Finished Natural Granite", "stone", "#4B4E52", 0.78, 0, 1, "stone", 1.2, "premium", "Slip-resistant flame-finished South Indian natural granite plinth stone"),
    ("stone_kadappa_black", "Kadappa Black Stone", "stone", "#232629", 0.65, 0, 1, "stone", 1.1, "standard", "Dense Kadappa black limestone cladding for plinths and water bands"),
    ("texture_weather_coat", "Weather-Coat Textured Plaster", "texture", "#EDE6DA", 0.92, 0, 1, "plaster", 1.2, "standard", "Elastomeric anti-fungal weather-coat textured exterior plaster"),
    ("tile_athangudi_veranda", "Athangudi Veranda Tile", "tile", "#9E4D36", 0.62, 0, 1, "tile", 0.8, "premium", "Handmade Chettinad Athangudi geometric cement veranda tile"),
    ("glass_tinted_frosted", "Tinted/Frosted Balcony Glass", "glass", "#9DB0B8", 0.35, 0.12, 0.62, "plaster", 1, "premium", "Toughened solar-tinted & privacy-frosted balcony glass"),
]

MATERIAL_CATEGORIES = ["paint", "texture", "stone", "wood", "glass", "metal", "concrete", "tile", "cladding", "roofing"]

PLANS = [
    # code, name, monthly generation jobs, max projects, price (cents)
    ("free", "Free", 10, 3, 0),
    ("pro", "Professional", 200, 50, 2900),
    ("studio", "Studio", 2000, 1000, 9900),
]
