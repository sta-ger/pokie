import fs from "fs";
import readline from "readline";
import zlib from "zlib";

async function *readLines(input: NodeJS.ReadableStream, onCleanup: () => void): AsyncGenerator<string> {
    const reader = readline.createInterface({input, crlfDelay: Infinity});
    try {
        for await (const line of reader) {
            if (line.length > 0) yield line;
        }
    } finally {
        reader.close();
        onCleanup();
    }
}

export function readStakeEngineTextLines(filePath: string): AsyncGenerator<string> {
    const source = fs.createReadStream(filePath);
    return readLines(source, () => source.destroy());
}

export function readStakeEngineZstdLines(filePath: string): AsyncGenerator<string> {
    const source = fs.createReadStream(filePath);
    const decompressed = zlib.createZstdDecompress();
    source.on("error", (error) => decompressed.destroy(error));
    source.pipe(decompressed);
    return readLines(decompressed, () => {
        source.destroy();
        decompressed.destroy();
    });
}
