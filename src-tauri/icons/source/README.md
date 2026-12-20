# App icon source

`og-mage.svg` is the source of the app icon: an original bald mage with "OG" glowing as rune marks on his scalp.
To change the icon, edit the SVG, then:

    inkscape og-mage.svg -o og-mage-1024.png -w 1024 -h 1024
    npx tauri icon src-tauri/icons/source/og-mage-1024.png -o src-tauri/icons    # from the repo root
    rm -rf src-tauri/icons/android src-tauri/icons/ios
    convert og-mage-1024.png -resize 96x96 ../../../src/assets/og-mark.png   # the mark in the app's rail
    convert og-mage-1024.png -resize 64x64 ../../../public/favicon.png
