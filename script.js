/* -----------------------------------------------------------------------------
定数
----------------------------------------------------------------------------- */

const USE_CANVAS_FILTER_BLUR = false;
const GAUSSKERN = 6.0;
const POSTERIZATION_STEP = 256 / 64;
const NOISE_RANGE = 8;

const toolElements = {
    blur: document.getElementById("select-blur"),
    blurAmount: document.getElementById("blur-amount"),
    mosaic: document.getElementById("select-mosaic"),
    mosaicAmount: document.getElementById("mosaic-amount"),
    black: document.getElementById("select-black"),
    undo: document.getElementById("undo"),
    redo: document.getElementById("redo"),
    save: document.getElementById("save")
};

/* -----------------------------------------------------------------------------
ツール切替クラス
----------------------------------------------------------------------------- */

const toolMode = {
    mode: 0,
    elements: [toolElements.blur, toolElements.mosaic, toolElements.black],
    change: (mode) => {
        toolMode.mode = mode;

        for (let i = 0; i < toolMode.elements.length; i++) {
            if (i == mode) {
                toolMode.elements[i].classList.add("active");
            } else {
                toolMode.elements[i].classList.remove("active");
            }
        }
    }
};

/* -----------------------------------------------------------------------------
スライダー描画イベント
----------------------------------------------------------------------------- */

function setAmountEvent(element, textElement, textFormat) {
    const update = () => {
        const percent = (element.value - element.min) / (element.max - element.min);

        element.style.background =
            "linear-gradient(to right, var(--color-orange-2) " +
            (percent * 100) +
            "%, var(--color-orange-3) " +
            (percent * 100) +
            "%)";

        textElement.innerText = textFormat.replace("{}", element.value);
    };

    element.addEventListener("input", () => update());

    update();
}

setAmountEvent(toolElements.blurAmount, toolElements.blur, "ぼかし: {} px");
setAmountEvent(toolElements.mosaicAmount, toolElements.mosaic, "モザイク: {} px");

/* -----------------------------------------------------------------------------
キャンバス管理クラス
----------------------------------------------------------------------------- */

const context = {
    image: null,
    name: "",
    margin: 32,
    width: -1,
    height: -1,
    element: {
        view: document.getElementById("view"),
        over: document.getElementById("view-over"),
        image: document.createElement("canvas"),
        setSize: () => {
            context.element.view.width = context.width;
            context.element.view.height = context.height;
            context.element.over.width = context.width + context.margin * 2;
            context.element.over.height = context.height + context.margin * 2;
            context.element.image.width = context.width;
            context.element.image.height = context.height;
        }
    },
    canvas: {
        view: null,
        over: null,
        image: null,
        init: () => {
            context.canvas.view = context.element.view.getContext("2d");
            context.canvas.over = context.element.over.getContext("2d");
            context.canvas.image = context.element.image.getContext("2d");

            context.canvas.view.imageSmoothingEnabled = false;
            context.canvas.over.imageSmoothingEnabled = false;
            context.canvas.image.imageSmoothingEnabled = false;
        },
        setImage: () => {
            context.canvas.view.drawImage(context.image, 0, 0);
            context.canvas.image.drawImage(context.image, 0, 0);
        }
    },
    selection: {
        x1: -1,
        y1: -1,
        x2: -1,
        y2: -1,
        get startX() {
            const s = context.selection;

            return s.x1 < s.x2 ? s.x1 : s.x2;
        },
        get startY() {
            const s = context.selection;

            return s.y1 < s.y2 ? s.y1 : s.y2;
        },
        get width() {
            const s = context.selection;

            return (s.x2 - s.x1) * (s.x1 < s.x2 ? 1 : -1);
        },
        get height() {
            const s = context.selection;

            return (s.y2 - s.y1) * (s.y1 < s.y2 ? 1 : -1);
        },
        get endX() {
            const s = context.selection;

            return s.startX + s.width;
        },
        get endY() {
            const s = context.selection;

            return s.startY + s.height;
        },
        map: (value, max) => {
            if (value < context.margin) {
                return 0;
            } else if (value > context.margin + max) {
                return max;
            } else {
                return value - context.margin;
            }
        },
        mapX: (x) => context.selection.map(x, context.width),
        mapY: (y) => context.selection.map(y, context.height),
        init: () => {
            context.selection.x1 = -1;
            context.selection.y1 = -1;
            context.selection.x2 = -1;
            context.selection.y2 = -1;
        }
    },
    snap: {
        index: -1,
        data: [],
        init: () => {
            const s = context.snap;

            s.index = -1;

            s.data.splice(0);
            s.push();
        },
        push: () => {
            const s = context.snap;

            if (s.index != s.data.length - 1)
                s.data = s.data.slice(0, s.index + 1);

            s.data.push(context.canvas.view.getImageData(0, 0, context.width, context.height));

            s.index++;

            context.updateUndoRedoButton();
        },
        put: () => {
            context.canvas.view.putImageData(context.snap.data[context.snap.index], 0, 0);
        }
    },
    set: () => {
        context.width = context.image.naturalWidth;
        context.height = context.image.naturalHeight;

        context.element.setSize();
        context.canvas.setImage();
        context.snap.init();
    },
    blur: (blurAmount) => {
        // 畳み込みを利用しても重い

        const cv = context.canvas.view;
        const ci = context.canvas.image;
        const s = context.selection;

        if (s.x2 < 0 || s.y2 < 0 || s.width <= 0 || s.height <= 0)
            return;

        const makeGaussKernel = (sigma) => {
            const size = Math.floor(Math.max(3, GAUSSKERN * sigma));
            const sizeHalf = Math.floor(size / 2);
            const ss = Math.sqrt(2 * Math.PI) * sigma;
            const s2 = -2 * sigma * sigma;

            let norm = 0;
            const kernel = [];

            for (let i = -sizeHalf; i <= sizeHalf; i++) {
                const value = Math.exp((i * i) / s2) / ss;

                kernel.push(value);

                norm += value;
            }

            return kernel.map((v) => v / norm);
        };

        const kernel = makeGaussKernel(Math.floor((blurAmount + 1) / 2) * 2 - 1);
        const kernelHalf = Math.floor(kernel.length / 2);

        const imageData = ci.getImageData(s.startX, s.startY, s.width, s.height);
        const data = imageData.data;
        const bufferedData = new Uint8Array(s.width * s.height);

        const minmax = (v, min, max) => (v < min ? min : v > max ? max : v);

        for (let ch = 0; ch < 4; ch++) {
            for (let y = 0; y < s.height; y++) {
                const shift = y * s.width;

                for (let x = 0; x < s.width; x++) {
                    let sum = 0;

                    for (let i = 0; i < kernel.length; i++) {
                        const targetX = minmax(x + i - kernelHalf, 0, s.width - 1);

                        sum += data[(shift + targetX) * 4 + ch] * kernel[i];
                    }

                    bufferedData[shift + x] = sum;
                }
            }

            for (let y = 0; y < s.height; y++) {
                const shift = y * s.width;

                for (let x = 0; x < s.width; x++) {
                    let sum = 0;

                    for (let i = 0; i < kernel.length; i++) {
                        const targetY = minmax(y + i - kernelHalf, 0, s.height - 1);

                        sum += bufferedData[targetY * s.width + x] * kernel[i];
                    }

                    data[(shift + x) * 4 + ch] = sum;
                }
            }
        }

        const posterize = (v) => Math.floor(v / POSTERIZATION_STEP) * POSTERIZATION_STEP;

        for (let i = 0; i < data.length; i += 4) {
            data[i] = posterize(data[i]);
            data[i + 1] = posterize(data[i + 1]);
            data[i + 2] = posterize(data[i + 2]);
        }

        cv.putImageData(imageData, s.startX, s.startY);

        context.snap.push();
        context.updateUndoRedoButton();
    },
    blurUsingCanvasFilter: (blurAmount) => {
        const c = context.canvas.view;
        const s = context.selection;

        if (s.x2 < 0 || s.y2 < 0 || s.width <= 0 || s.height <= 0)
            return;

        c.save();
        c.beginPath();
        c.rect(s.startX, s.startY, s.width, s.height);
        c.clip();
        c.globalCompositeOperation = "source-in";
        c.filter = `blur(${blurAmount}px)`;
        c.drawImage(context.image, 0, 0);
        c.globalCompositeOperation = "source-over";
        c.filter = "none";
        c.restore();

        const imageData = c.getImageData(s.startX, s.startY, s.width, s.height);
        const data = imageData.data;

        const posterize = (v) => Math.floor(v / POSTERIZATION_STEP) * POSTERIZATION_STEP;

        for (let i = 0; i < data.length; i += 4) {
            data[i] = posterize(data[i]);
            data[i + 1] = posterize(data[i + 1]);
            data[i + 2] = posterize(data[i + 2]);
        }

        c.putImageData(imageData, s.startX, s.startY);

        context.snap.push();
        context.updateUndoRedoButton();
    },
    mosaic: (mosaicAmount) => {
        const cv = context.canvas.view;
        const ci = context.canvas.image;
        const s = context.selection;

        if (s.x2 < 0 || s.y2 < 0 || s.width <= 0 || s.height <= 0)
            return;

        const overlap = {
            startX: Math.floor(s.startX / mosaicAmount) * mosaicAmount,
            startY: Math.floor(s.startY / mosaicAmount) * mosaicAmount,
            width: -1,
            height: -1
        };

        overlap.width = Math.ceil(s.endX / mosaicAmount) * mosaicAmount - overlap.startX;
        overlap.height = Math.ceil(s.endY / mosaicAmount) * mosaicAmount - overlap.startY;

        const imageData = ci.getImageData(overlap.startX, overlap.startY, overlap.width, overlap.height);
        const data = imageData.data;

        const minmax = (v, min, max) => (v < min ? min : v > max ? max : v);
        const addNoise = (v) => minmax(v + parseInt(Math.random() * 2 * NOISE_RANGE) - NOISE_RANGE, 0, 255);

        cv.clearRect(s.startX, s.startY, s.width, s.height);

        for (let blockY = overlap.startY; blockY < overlap.startY + overlap.height; blockY += mosaicAmount) {
            for (let blockX = overlap.startX; blockX < overlap.startX + overlap.width; blockX += mosaicAmount) {
                let bufferedColorSum = [0, 0, 0, 0];

                for (let y = blockY; y < blockY + mosaicAmount; y++) {
                    for (let x = blockX; x < blockX + mosaicAmount; x++) {
                        const index = ((y - overlap.startY) * overlap.width + (x - overlap.startX)) * 4;

                        for (let i = 0; i < 4; i++) bufferedColorSum[i] += data[index + i];
                    }
                }

                bufferedColorSum = bufferedColorSum.map((v) => parseInt(v / mosaicAmount / mosaicAmount));

                bufferedColorSum[0] = addNoise(bufferedColorSum[0]);
                bufferedColorSum[1] = addNoise(bufferedColorSum[1]);
                bufferedColorSum[2] = addNoise(bufferedColorSum[2]);
                bufferedColorSum[3] = bufferedColorSum[3] / 255;

                cv.fillStyle = `rgba(${bufferedColorSum.join(",")})`;

                const fillX = Math.max(blockX, s.startX);
                const fillY = Math.max(blockY, s.startY);
                const fillWidth = blockX - fillX + Math.min(mosaicAmount, mosaicAmount - (blockX + mosaicAmount - s.endX));
                const fillHeight = blockY - fillY + Math.min(mosaicAmount, mosaicAmount - (blockY + mosaicAmount - s.endY));

                cv.fillRect(fillX, fillY, fillWidth, fillHeight);
            }
        }

        context.snap.push();
        context.updateUndoRedoButton();
    },
    black: () => {
        const c = context.canvas.view;
        const s = context.selection;

        if (s.x2 < 0 || s.y2 < 0 || s.width <= 0 || s.height <= 0)
            return;

        c.fillStyle = "black";
        c.fillRect(s.startX, s.startY, s.width, s.height);

        context.snap.push();
        context.updateUndoRedoButton();
    },
    undo: () => {
        context.snap.index--;

        context.snap.put();
        context.updateUndoRedoButton();
    },
    redo: () => {
        context.snap.index++;

        context.snap.put();
        context.updateUndoRedoButton();
    },
    clearCanvas: () => {
        context.canvas.view.clearRect(0, 0, context.width, context.height);
    },
    clearOverCanvas: () => {
        context.canvas.over.clearRect(
            0,
            0,
            context.width + context.margin * 2,
            context.height + context.margin * 2
        );
    },
    updateUndoRedoButton: () => {
        toolElements.undo.disabled = context.snap.index <= 0;
        toolElements.redo.disabled = context.snap.index >= context.snap.data.length - 1;
    }
};

context.canvas.init();

/* -----------------------------------------------------------------------------
ファイル読込・保存イベント
----------------------------------------------------------------------------- */

function setImageFile(file) {
    if (!file)
        return;

    const fileReader = new FileReader();

    fileReader.onload = (event) =>
        setImageData(event.target.result, file.name.substring(0, file.name.lastIndexOf(".")));

    fileReader.onerror = (event) =>
        alert("画像ファイルの読み込みに失敗しました。");

    fileReader.readAsDataURL(file);
}

function setImageData(data, name = "image") {
    if (!data)
        return;

    context.name = name;

    context.image = new Image();
    context.image.src = data;

    context.image.addEventListener("load", () => {
        context.set();

        document.getElementById("splash").classList.add("hide");
        document.getElementById("panel").classList.remove("hide");
        document.getElementById("view").classList.remove("hide");
        document.getElementById("view-tooltip").classList.remove("hide");
    });

    document.getElementById("browse").value = "";
}

function saveImageFile() {
    const anchorElement = document.createElement("a");

    anchorElement.href = context.element.view.toDataURL("image/png");
    anchorElement.download = context.name + "_edited.png";

    anchorElement.click();
}

document.getElementById("browse").addEventListener("change", (event) => setImageFile(event.target.files[0]));

/* -----------------------------------------------------------------------------
ファイル読込・保存イベント（クリップボード関連）
----------------------------------------------------------------------------- */

const contentEditableElement = document.getElementById("drop-area");
const previewAreaElement = document.getElementById("preview-area");
const previewElement = document.getElementById("preview");

async function setImageFromClipboard() {
    if (navigator.clipboard) {
        // ローカル・HTTPS環境用

        try {
            const items = await navigator.clipboard.read();

            if (!items || items.length == 0 || !items[0].types.includes("image/png")) {
                alert("クリップボードに画像がありません。");

                return;
            }

            setImageData(URL.createObjectURL(await items[0].getType("image/png")));
        } catch (error) {
            alert("クリップボードを読み取る権限がありません。");

            console.error(error);
        }
    } else {
        // HTTP環境用

        contentEditableElement.focus();

        if (!document.execCommand("paste", false))
            alert("貼り付けを実行する権限がありません。");
    }
}

function saveImageToClipboard() {
    if (navigator.clipboard) {
        // ローカル・HTTPS環境用

        context.element.view.toBlob(async (blob) => {
            await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);

            alert("クリップボードに画像をコピーしました。");
        });
    } else {
        // HTTP環境用

        previewElement.src = context.element.view.toDataURL("image/png");

        previewAreaElement.classList.remove("hide");
    }
}

function closePreviewArea() {
    previewAreaElement.classList.add("hide");
}

contentEditableElement.addEventListener("input", (event) => {
    // Firefox用

    const divElement = document.createElement("div");

    divElement.innerHTML = this.innerHTML;

    const imageElement = divElement.querySelector("img");

    if (imageElement)
        setImageData(imageElement.src);

    contentEditableElement.innerHTML = "";
});

contentEditableElement.addEventListener("paste", (event) => {
    // Google Chrome用

    if (
        !event.clipboardData ||
        !event.clipboardData.types ||
        event.clipboardData.types.length == 0 ||
        event.clipboardData.types[0] != "Files"
    )
        return true;

    setImageFile(event.clipboardData.items[0].getAsFile());

    contentEditableElement.innerHTML = "";
});

document.addEventListener("copy", (event) => saveImageToClipboard());

/* -----------------------------------------------------------------------------
キャンバス操作イベント
----------------------------------------------------------------------------- */

function viewOnPointerDown(event) {
    const s = context.selection;

    s.x1 = s.mapX(event.layerX);
    s.y1 = s.mapY(event.layerY);

    context.element.over.addEventListener("pointermove", viewOnPointerMove, false);

    document.getElementById("panel").classList.add("hide");
}

function viewOnPointerMove(event) {
    const c = context.canvas.over;
    const s = context.selection;

    context.clearOverCanvas();

    s.x2 = s.mapX(event.layerX);
    s.y2 = s.mapY(event.layerY);

    c.lineWidth = 2;
    c.strokeStyle = "red";

    c.strokeRect(
        s.startX + context.margin + 1,
        s.startY + context.margin + 1,
        s.width - 2,
        s.height - 2
    );
}

function viewOnPointerUp(event) {
    switch (toolMode.mode) {
        case 0:
            if (USE_CANVAS_FILTER_BLUR) {
                context.blurUsingCanvasFilter(parseInt(toolElements.blurAmount.value));
            } else {
                context.blur(parseInt(toolElements.blurAmount.value));
            }
            break;
        case 1:
            context.mosaic(parseInt(toolElements.mosaicAmount.value));
            break;
        case 2:
            context.black();
            break;
    }

    context.selection.init();
    context.clearOverCanvas();

    context.element.over.removeEventListener("pointermove", viewOnPointerMove, false);

    document.getElementById("panel").classList.remove("hide");
}

function viewOnPointerLeave(event) {
    viewOnPointerUp(event);
}

context.element.over.addEventListener("pointerdown", viewOnPointerDown, false);
context.element.over.addEventListener("pointerup", viewOnPointerUp, false);
context.element.over.addEventListener("pointerleave", viewOnPointerLeave, false);

/* -----------------------------------------------------------------------------
ファイルD&Dイベント
----------------------------------------------------------------------------- */

const dropAreaElement = document.getElementById("drop-area");

function dropZoneOnDragOver(event) {
    event.preventDefault();

    dropAreaElement.classList.add("active");

    event.dataTransfer.dropEffect = "copy";
}

function dropZoneOnDragLeave(event) {
    event.preventDefault();

    dropAreaElement.classList.remove("active");
}

function dropZoneOnDrop(event) {
    event.preventDefault();

    dropAreaElement.classList.remove("active");

    setImageFile(event.dataTransfer.files[0]);
}

dropAreaElement.addEventListener("dragover", dropZoneOnDragOver);
dropAreaElement.addEventListener("dragleave", dropZoneOnDragLeave);
dropAreaElement.addEventListener("drop", dropZoneOnDrop);
