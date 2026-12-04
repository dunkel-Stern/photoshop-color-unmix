# Color Unmix (Photoshop UXP Plugin)

Works best on images with flat or near-flat light backgrounds.

Remove a flat background color, such as white or another light studio background, by converting it into real transparency using color unmixing.

## New in 2.0

- **Product + Shadow** pairs an original studio photo with a clean, aligned cutout that you supply. It keeps the product above the recovered shadow, preserves the cutout's mask, and stores the original layers in a hidden group. One Undo restores the previous layer arrangement.
- **Live Preview** lets you compare the result on white, gray, black, or a custom background. Click a point in Fit to inspect it at 100%. Fit can show just the shadow when a cutout mask is too large to sample at source resolution.
- **Shadow Color** sets how much of the recovered color bleed to retain, from neutral to original color. Select the generated group and use **Apply to selected group** to adjust it later, including after reopening the PSD.
- The panel uses Photoshop's native Spectrum controls and scrolls in compact layouts. The single-layer **Run Color Unmix** and **Mask from transparency** actions are still available.

<img src="demo/color-unmix-2-fit.jpg" alt="Full Photoshop Color Unmix panel with the peach demo in Fit on 50% gray and Product + Shadow controls expanded" width="242"> <img src="demo/color-unmix-2-detail.jpg" alt="Full Photoshop Color Unmix panel showing the peach edge at 100% on black with the Shadow Color controls expanded" width="242">

See the peach demo below for [Live Preview](#8-live-preview-on-white-gray-and-black) and the [Shadow Color comparison](#9-shadow-color-on-the-same-gray-background).

## What this plugin does

This plugin removes a known flat color from an image and converts it into transparency while preserving color and shadow information.

It is based on mathematical color unmixing, not AI or subject detection.

Its main strength is preserving baked-in shadow, color bleed, and soft edge variation as usable transparency for PNG, WebP, and other composited assets.

## What it is NOT

This is not automatic background removal.

- It does not detect subjects
- It does not work on complex or mixed backgrounds
- It assumes a flat or near-flat known background color
- It is not a replacement for Photoshop masking tools on arbitrary images

If your image has a complex background, use Photoshop selection and masking tools instead.

## What makes it useful

Unlike typical masking or threshold-based removal, this plugin can preserve:

- soft shadows
- edge detail
- color bleed
- semi-transparent transitions

This makes it useful when you want transparency that still carries the baked-in light interaction from the original setup.

## Recommended shadow workflow

If you want to preserve soft shadows, the best workflow is usually:

1. Create a clean object layer without background and without shadows
2. Use Color Unmix on the original flat-background image
3. Keep the unmix result as a separate shadow and color-contribution layer
4. Composite both layers together on the new background

In other words:

- clean object layer = main subject
- Color Unmix layer = shadow and color contribution layer

This usually gives better control than trying to use the unmix result alone as the final cutout.

## Important limitation

Color Unmix removes the chosen background color mathematically. It does not relight the image for a new background.

Because of that, light-tinted shadows or reflections can behave strangely on darker backgrounds.

Example:
- if a shadow contains a light color tint from the original background
- and you place the result on a background darker than that tint

the shadow may turn into an unnatural light cast instead of looking physically correct.

This can already be seen in the raw result on black in Example 5, and it can still remain visible even after compositing with a clean masked object layer, as shown in Example 7.

For this reason, the plugin works best when:

- the background is flat and known
- the result is used as a transparency extraction tool
- shadows are handled as a separate compositing layer when needed

## Example workflow

These examples show what Color Unmix actually does.

It is not automatic background removal.  
It removes a known flat background color into transparency, which is especially useful for extracting shadow and color contribution layers.

### 1. Original image on white background

<img src="demo/demo-01-original.jpg" width="700">

### 2. Color Unmix result on the original white background

<img src="demo/demo-02-after-on-white.jpg" width="700">

On the original white background, the result should look nearly identical to the source image.

This is expected.

Color Unmix is not meant to visibly change the image on its original flat background.  
Its purpose is to convert that background color into transparency, so the image can be reused on other backgrounds while preserving extracted shadow and color-contribution information.

### 3. Color Unmix result on transparency

<img src="demo/demo-03-after-on-transparency.jpg" width="700">

This shows the extracted transparency directly, before placing the result on a new background.

It makes the semi-transparent structure more visible:
- preserved soft shadow information
- preserved semi-transparent edge detail
- preserved color contribution from the original background interaction

### 4. Raw Color Unmix result on a 50% gray background

<img src="demo/demo-04-after-on-gray.jpg" width="700">

On a different background, the extracted transparency starts to become visible.

This shows what the Color Unmix result contains by itself:
- preserved shadow contribution
- preserved color contribution
- preserved semi-transparent edge information

This is useful for compositing, but it is not the same as a finished clean cutout.

### 5. Raw Color Unmix result on a black background

<img src="demo/demo-05-after-on-black.jpg" width="700">

A dark background is a stress test for the raw Color Unmix result.

This makes the extracted shadow and color contribution much more obvious, but it also shows an important limitation:
light-tinted shadow or reflection information from the original background can turn into unnatural light cast on darker backgrounds.

### 6. Composited workflow on 50% gray:
clean masked object layer on top, Color Unmix result used as shadow and color contribution layer underneath

<img src="demo/demo-06-gray-with-clean-object-layer.jpg" width="700">

This shows the practical workflow for a more controlled final result:
the clean object is separated from the unmix layer, while the unmix layer is used mainly to preserve shadow and color contribution.

### 7. Composited workflow on black:
clean masked object layer on top, Color Unmix result used as shadow and color contribution layer underneath

<img src="demo/demo-07-black-with-clean-object-layer.jpg" width="700">

This example shows that even with the composited workflow, darker backgrounds can still reveal a limitation of the method:
if the extracted shadow contains light-tinted contribution from the original background, it can still look unnaturally bright.

So this workflow improves control, but it does not fully solve that limitation in every case.

### 8. Live Preview on white, gray, and black

The same peach photo and clean product cutout from the examples above, combined with **Product + Shadow**. In the panel, switch backgrounds in Fit and click the edge where the peach meets its shadow to inspect it at 100%.

<img src="demo/live-preview-panel.png" alt="Photoshop Live Preview panels showing the peaches in Fit on gray and black, and a 100% detail of the peach edge on black" width="900">

The full-size Photoshop exports below show the same Product + Shadow group on each background, with Shadow Color set to 100%.

<img src="demo/live-preview-backgrounds.jpg" alt="Three Photoshop exports of the same peach composite on white, 50% gray, and black" width="900">

### 9. Shadow Color on the same gray background

The cutout and gray background are identical in all three exports. At **0%** the recovered shadow is neutral, at **50%** it keeps part of the warm reflection, and at **100%** it keeps the original recovered color. The close-ups show the same area just below the fruit.

<img src="demo/shadow-color-comparison.jpg" alt="The same peach composite on gray at 0%, 50%, and 100% Shadow Color, with close-ups of the warm tint below the fruit" width="900">

## Best use cases

- flat or near-flat light backgrounds
- preserving baked-in color bleed in transparency
- preserving soft shadow color variation
- preparing PNG or WebP assets with usable semi-transparent shadow and edge information
- logos, objects, and assets that need to be composited onto different backgrounds
- cleaning white or light background halos from edge pixels
- extracting shadow and color-contribution layers for manual compositing

## Features

- Remove white or any RGB color
- Adjustable tolerance
- Works on raster layers
- Optional: convert transparency to layer mask

## Installation

1. Download the `color-unmix-v2.0.0.ccx` installer from [GitHub Releases](https://github.com/dunkel-Stern/photoshop-color-unmix/releases/latest).
2. Open it with Creative Cloud Desktop.
3. In Photoshop, choose **Plugins → Color Unmix Transparency → Color Unmix**.

Version 2.0 was tested in Photoshop 2027 (28.0) on Windows. Product + Shadow requires an 8-bit RGB document with the original photo and cutout on separate, aligned pixel layers.

## Usage

1. Select a raster layer
2. Choose target color, default is white
3. Click **Run Color Unmix**
4. Optional: click **Mask from transparency**

## Author

T. Podroushnyack
