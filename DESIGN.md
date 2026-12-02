# EmberReady design record

## World

A fire-adaptation field planner laid out like a precise municipal risk worksheet. Warm ivory paper carries the work surfaces; deep pine ink and thin surveyed rules make the interface feel measured rather than alarming. The two plan canvases use a dark ink drawing bed with ember orange, leaf green, safe blue and paper-colored annotations. Ember red appears only where risk or fire exposure is being communicated, never as decoration.

Mode: Operate. The user is comparing scenarios and completing a preparedness task. Familiar controls, readable tables, explicit labels and strong keyboard paths outrank novelty.

## Tokens

```
--paper:  #f6f1e6   page ground
--panel:  #fbf8ef   work surface
--ink:    #17241f   primary text
--muted:  #52635c   secondary text
--line:   #cfc7b8   hairline borders
--bed:    #14241f   canvas drawing bed
--pine:   #245744   constructive actions and vegetation
--ember:  #ad4217   risk, heat and primary action
--gold:   #d7a33a   caution and zone labels
--safe:   #39788d   evacuation, water and accessible paths
--bad:    #9c2f24   failed constraints
--good:   #2f704f   positive margins
```

Canvas colors use the same family at higher saturation against `--bed`. Focus rings use `--safe` with a pale outer halo. Text and control contrast targets WCAG 2.2 AA.

## Type

- One system sans family carries title, controls, tables and body: Avenir Next, Segoe UI, system-ui, sans-serif.
- Title is 1.55 rem, weight 750, tracking -0.025 em. Section headings are 1.02 rem, weight 720. No eyebrow or kicker text and no tagline below the title.
- UI base is 0.92 rem. Dense labels are 0.78 rem but never below 12 px.
- Numeric readouts use tabular figures through `font-variant-numeric`, not a monospace costume.

## Composition

A compact header holds only the product title, a synthetic-data badge and print/export actions. A four-tab workbench follows: Defensible space, Evacuation planner, Impact model, Checklist. The default workbench uses a wide canvas beside an inspector column. Lower panels expose zone scores, mitigation ranking and model equations in progressive disclosure. Evacuation uses a floor plan canvas beside occupant and exit controls, then a result timeline. The impact model uses comparison tables and sensitivity bars, not decorative metric cards. At 980 px columns stack; at 420 px controls wrap and canvases keep a usable aspect ratio without horizontal page scrolling.

## Interaction and motion

The authored moment is the ember exposure overlay breathing gently across the yard canvas when scenario inputs change, plus evacuation route traces drawing on the floor plan. Motion is short, state-linked and disabled under `prefers-reduced-motion`. Controls receive 140 to 180 ms hover and focus transitions only.

## Accessibility commitment

Every canvas has a text equivalent and a keyboard-accessible editing path. Pointer dragging is optional, never required. Controls use native buttons, inputs, select elements and fieldsets. Dynamic outcomes use polite live regions. Checklist print output is high contrast black on white and avoids relying on hue alone.

## Print

Only the checklist article prints. Navigation, canvases and edit controls are suppressed. The print page keeps section order, checkboxes, blanks and the model disclaimer legible on letter or A4.
