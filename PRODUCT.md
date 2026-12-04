# EmberReady: product truth

## What it is

EmberReady is a zero-login, fully synthetic home fire and wildfire readiness workbench. It helps a household or educator see how fuel placement around a home changes modeled ignition exposure, then test whether every household member can reach an accessible exit before a conservative smoke hazard threshold. Every neighborhood, floor plan, occupant, hazard and measurement is fictional. The model is a transparent planning proxy, not an engineering certification, emergency prediction or substitute for local fire guidance.

## Who uses it and where

A student, family member, caregiver or educator opening a single offline-capable browser page. The mode is Operate: users choose a synthetic preset, inspect a yard map, edit hazards with pointer or keyboard controls, compare mitigation bundles, configure an evacuation scenario, and print a household checklist. No account, network call, tracking, real address or personal identifier is part of the product.

## Behavior contract

- Starts on a synthetic suburban-edge preset with all example data clearly labeled.
- Users can switch among three synthetic parcels and three synthetic floor plans without keeping any real-world location data.
- Yard hazards can be selected, moved, rotated, removed and added. Every pointer edit has a keyboard-accessible form or button alternative.
- Defensible space is measured from the structure edge in feet using Zone 0 at 0 to 5 ft, Zone 1 at 5 to 30 ft, and Zone 2 at 30 to 100 ft.
- Ignition scoring is deterministic and explainable. It separates fuel exposure, clearance compliance, structural vulnerability and environmental amplification.
- Mitigation comparisons are counterfactual estimates. They are never presented as guaranteed survival, savings or code compliance.
- Evacuation estimates use authored route distances, mobility speeds, alarm notification, assistance dependencies, exit width, smoke obstruction and t-squared fire growth. Each result names its limiting factor.
- The fire-origin room and fire-weather wind drive a deterministic directional smoke-plume proxy. It scores room exposure, marks corridors above the conservative screening threshold as unavailable, slows movement on smoke-impaired paths and can change the recommended exit. A route that starts in the fire-origin room can pass through the initial contiguous plume as immediate egress with a smoke penalty rather than being treated as already blocked. Route ranking includes both smoke exposure and the authored congestion factor because both change modeled travel time.
- A household member needing assistance cannot exit before the assigned helper reaches them in the model.
- Print output is a practical household checklist, one or two pages, with blanks for real household choices. The app never fills those blanks with personal data.
- State can be copied as a local JSON export. No automatic persistence is required.

## Voice

Plain, calm, evidence-linked language. Numbers carry units. The product speaks in modeled, estimated and assumed terms. It never commands a user during an emergency and never replaces 911, local officials or a licensed fire professional.
