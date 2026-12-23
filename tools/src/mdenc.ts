import * as yargs from 'yargs'
import { hideBin } from 'yargs/helpers'
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CryptoHelperFactory } from '../../src/services/CryptoHelperFactory.ts';
import { FileDataHelper, JsonFileEncoding } from "../../src/services/FileDataHelper.ts";
import * as Constants from '../../src/services/Constants.ts';
import * as InPlaceConstants from '../../src/features/feature-inplace-encrypt/FeatureInplaceConstants.ts';
import { findEncryptFences, getFenceStart } from '../../src/features/feature-inplace-encrypt/EncryptFences.ts';
import { FeatureInplaceTextAnalysis } from '../../src/features/feature-inplace-encrypt/featureInplaceTextAnalysis.ts';

interface Listing {
    featureType: 'InPlace' | 'WholeNote';
    fullPath: string;
    relativePath: string;
    extension: string;
    content: string | undefined;
}

interface TestResult{
    listing: Listing;
    success: boolean;
    message: string;
}

interface DecryptResult{
    listing: Listing;
    success: boolean;
    message: string;
    outFile: string | undefined;
}

interface PasswordMatch {
    plaintext: string;
    passwordNumber: number;
}

async function tryPasswords(
    passwords: string[],
    decrypt: (password: string) => Promise<string | null>
): Promise<PasswordMatch | null> {
    for (const [index, password] of passwords.entries()) {
        const plaintext = await decrypt(password);
        if (plaintext !== null) {
            return { plaintext, passwordNumber: index + 1 };
        }
    }
    return null;
}

interface InlineBlock {
    start: number;
    end: number;
    line: number;
    position: number;
    encryptedText: string;
    label?: string;
}

type InlineDecryption = InlineBlock & (
    | { success: true; match: PasswordMatch }
    | { success: false; error: 'cannot decrypt' | 'unknown format' | 'unable to decrypt' }
);

function* scanInlineBlocks(content: string): IterableIterator<InlineBlock> {
    let lineOffset = 0;
    for (const [lineIndex, line] of content.split('\n').entries()) {
        // Prefer the complete hidden wrapper, and scan only the original source.
        const matcher = /%%🔐(.*?)🔐%%|🔐(.*?)🔐/g;
        for (const match of line.matchAll(matcher)) {
            const start = lineOffset + match.index;
            yield {
                start,
                end: start + match[0].length,
                line: lineIndex + 1,
                // Keep diagnostics at the lock icon, including for hidden blocks.
                position: match.index + (match[1] !== undefined ? 2 : 0) + 1,
                encryptedText: `🔐${match[1] ?? match[2]}🔐`,
            };
        }
        lineOffset += line.length + 1;
    }
}

async function* decryptInlineBlocks(content: string, passwords: string[]): AsyncIterableIterator<InlineDecryption> {
    for (const block of scanInlineBlocks(content)) {
        const analysis = new FeatureInplaceTextAnalysis(block.encryptedText);
        if (!analysis.canDecrypt || analysis.decryptable == null) {
            yield { ...block, success: false, error: 'cannot decrypt' };
            continue;
        }
        const decryptable = analysis.decryptable;
        block.label = decryptable.label;
        const helper = CryptoHelperFactory.BuildFromDecryptableOrNull(decryptable);
        if (helper == null) {
            yield { ...block, success: false, error: 'unknown format' };
            continue;
        }
        const match = await tryPasswords(passwords, password => helper.decryptFromBase64(decryptable.base64CipherText, password));
        if (match == null) {
            yield { ...block, success: false, error: 'unable to decrypt' };
        } else {
            yield { ...block, success: true, match };
        }
    }
}

class ListCommandHandler {
    

    async argHandler( format : string ) {

        const cwd = process.cwd();

        let onStart : () => void;
        let onListing : (l:Listing) => void;
        let onEnd : () => void;
        
        const listings: Listing[] = [];


        if ( format === 'csv') {
            
            onStart = () => console.log( 'feature,fullPath,relativePath,extension' );
            onListing = (l) => console.log( `"${l.featureType}","${l.fullPath}","${l.relativePath}","${l.extension}"` );
            onEnd = () => {};

        } else if (format == 'json') {

            onStart = () => {};
            onListing = (l) => listings.push( l );
            onEnd = () => console.log( JSON.stringify( listings, null, 2 ) );

        } else if (format === 'table') {

            onStart = () => {};
            onListing = (l) => listings.push( l );
            onEnd = () => console.table( listings );

        }else{
            // Default
            onStart = () => {};
            onListing = (l) => console.log( `${l.relativePath}` );
            onEnd = () => {};
        }


        await this.output(
            cwd,
            onStart,
            onListing,
            onEnd
        );

    }

    async output(
        dir : string,
        startCallback : () => void,
        perItemCallback : (l:Listing) => void,
        endCallback : () => void
    ) : Promise<void> {
        startCallback();
        for await (const l of Utils.listings(dir, false)) {
            perItemCallback(l);
        }
        endCallback();
    }


}

class TestCommandHandler {

    async argHandler( passwords:string[], onlyListFails:boolean ) {

        const cwd = process.cwd();
        let hasFailure = false;

        for await (const listing of Utils.listings(cwd, true)) {

            if (listing.featureType == 'InPlace'){
                
                for await (const result of this.testForInPlaceDecryption( listing, passwords )) {
                    if (!result.success) {
                        hasFailure = true;
                    }
                    this.outputResult( result, onlyListFails );
                }

            } else if (listing.featureType == 'WholeNote'){
                
                const result = await this.testForWholeNoteDecryption( listing, passwords );
                if (!result.success) {
                    hasFailure = true;
                }
                this.outputResult( result, onlyListFails );

            }
        }

        if (hasFailure) {
            process.exitCode = 1;
        }

    }

    async * testForInPlaceDecryption( listing: Listing, passwords:string[] ) : AsyncIterableIterator<TestResult> {

        if ( listing.content == null ) {
            yield {
                listing,
                success: false,
                message: 'no content'
            };
            return;
        }

        for await (const result of decryptInlineBlocks(listing.content, passwords)) {
            const label = result.label ? `label "${result.label}", ` : '';
            const message = label + (result.success ? `password #${result.match.passwordNumber}` : result.error);
            yield {
                listing,
                success: result.success,
                message: `line ${result.line}, pos ${result.position}, ${message}`,
            };
        }

    }

    async testForWholeNoteDecryption( listing: Listing, passwords:string[] ) : Promise<TestResult> {
        if( listing.content == null || listing.content.length == 0 ){
            return {
                listing,
                success: false,
                message: 'no content'
            };
        }

        const fileData = JsonFileEncoding.decode( listing.content || '' );

        const ch = CryptoHelperFactory.BuildFromFileDataOrNull( fileData );
        if ( ch == null ){
            return {
                listing,
                success: false,
                message: 'Unknown format'
            };
        }
        
        const match = await tryPasswords(passwords, password => FileDataHelper.decrypt(fileData, password));
        if (match != null) {
            return {
                listing,
                success: true,
                message: `password #${match.passwordNumber}`,
            };
        }

        return {
            listing,
            success: false,
            message: 'unable to decrypt'
        };
    }

    outputResult(result: TestResult, onlyListFails:boolean) {
        if (onlyListFails && result.success) {
            return;
        }
        console.log( `${result.success ? 'PASSED' : 'FAILED'} => ${result.listing.relativePath} => ${result.message} => ${result.listing.featureType}` );
    }

    outputResults(results: TestResult[], onlyListFails:boolean) {
        for (const result of results) {
            this.outputResult( result, onlyListFails );
        }
    }
}

class DecryptCommandHandler{
    async argHandler( passwords:string[], outdir:string, dryrun:boolean ) {
        
        console.log( `decrypting${dryrun?' (dry run)':''}...` );

        const cwd = process.cwd();
        let hasFailure = false;

        for await (const listing of Utils.listings(cwd, true)) {

            if (listing.featureType == 'InPlace'){
                
                 const result = await this.decryptInPlaceListing( listing, passwords, outdir, dryrun );
                 if (!result.success) {
                     hasFailure = true;
                 }
                 this.outputResult( result );
                 
            } else if (listing.featureType == 'WholeNote'){
                
                const result = await this.decryptWholeNoteListing( listing, passwords, outdir, dryrun );
                if (!result.success) {
                    hasFailure = true;
                }
                this.outputResult( result );

            }
        }

        if (hasFailure) {
            process.exitCode = 1;
        }
    }
    
    async decryptInPlaceListing(listing: Listing, passwords: string[], outdir: string, dryrun: boolean) : Promise<DecryptResult> {
        const content = listing.content!;
        const fences = findEncryptFences(content);
        const parts: string[] = [];
        let offset = 0;
        for await (const result of decryptInlineBlocks(content, passwords)) {
            if (!result.success) {
                return {
                    listing,
                    success: false,
                    message: `ERROR: Line ${result.line}, pos ${result.position}, ${result.error}`,
                    outFile: undefined,
                };
            }
            // An encrypt block is replaced as a whole, like "Decrypt in-place" does in Obsidian
            const fence = fences.find(f => f.inner.trim() === content.slice(result.start, result.end) && result.start >= f.innerStart && result.end <= f.end);
            const start = fence ? getFenceStart(content, fence) : result.start;
            const end = fence ? fence.start + content.slice(fence.start, fence.end).replace(/\r?\n$/, '').length : result.end;
            parts.push(content.slice(offset, start), result.match.plaintext);
            offset = end;
        }
        parts.push(content.slice(offset));

        const outFile = path.join( outdir, listing.relativePath );

        if (!dryrun){
            const outFileDir = path.dirname( outFile );
            if (!fs.existsSync( outFileDir )){
                fs.mkdirSync( outFileDir, { recursive: true } );
            }
            fs.writeFileSync( outFile, parts.join('') );
        }

        return Promise.resolve({
            listing,
            success: true,
            message: 'Decrypted',
            outFile: outFile
        });
    }

    outputResult(result: DecryptResult) {
        console.log( `${result.message} : ${result.listing.relativePath}${result.outFile == null ? '' : ' => `' + result.outFile + '`'}` );
    }

    async decryptWholeNoteListing(listing: Listing, passwords: string[], outdir: string, dryrun:boolean ) : Promise<DecryptResult> {

        let outFile = path.join( outdir, listing.relativePath );

        // change extension
        const fileName = path.basename(outFile);
        const extension = path.extname(outFile);
        const newFileName = fileName.replace(extension, '.md');

        // final outfile
        outFile = path.join(path.dirname(outFile), newFileName);
        
        if (!dryrun){
            const outFileDir = path.dirname( outFile );
            if (!fs.existsSync( outFileDir )){
                fs.mkdirSync( outFileDir, { recursive: true } );
            }
        }

        if( listing.content == null || listing.content.length == 0 ){

            if (!dryrun){
                fs.writeFileSync( outFile, '' );
            }

            return {
                listing,
                success: true,
                message: 'WARN: Empty file',
                outFile: outFile
            };
        }

        const fileData = JsonFileEncoding.decode( listing.content || '' );

        const ch = CryptoHelperFactory.BuildFromFileDataOrNull( fileData );
        if ( ch == null ){
            return {
                listing,
                success: false,
                message: 'ERROR: Unknown format',
                outFile: undefined
            };
        }
        
        const match = await tryPasswords(passwords, password => FileDataHelper.decrypt(fileData, password));
        if (match != null) {
            if (!dryrun){
                fs.writeFileSync( outFile, match.plaintext );
            }

            return {
                listing,
                success: true,
                message: `Decrypted`,
                outFile: outFile
            };
        }

        return {
            listing,
            success: false,
            message: `ERROR: Unable to decrypt`,
            outFile: undefined
        };
    }
}

class Utils{
    static async * walk( dir : string ) : AsyncIterableIterator<string> {
        
        for await (const d of await fs.promises.opendir(dir)) {
            const entry = path.join(dir, d.name);
            if (d.isDirectory()) {
                yield* Utils.walk(entry);
            } else if (d.isFile()){
                yield entry;
            }
        }
    }

    static async * listings( dir : string, includeContent: boolean ) : AsyncIterableIterator<Listing> {
        
        for await (const p of Utils.walk( dir )) {
    
            const ext = path.extname(p).toLowerCase().slice(1);

            // exit early if not a relevant file
            if ( !['md', ...Constants.ENCRYPTED_FILE_EXTENSIONS].includes( ext ) ){
                continue;
            }
            
            const relativePath = '.' + path.sep + path.relative(dir, p);
            const content = ( includeContent || ext == 'md' ) ? await fs.promises.readFile( p, 'utf8' ) : undefined;
            
			// could have inplace encrypted notes
			if ( ext == 'md' ){
				
				if ( InPlaceConstants._PREFIXES.some( (prefix) => content!.includes(prefix) ) ){
					yield {
						featureType: 'InPlace',
						fullPath: p,
                        relativePath: relativePath,
                        extension: ext,
                        content: includeContent ? content : undefined
                    }
                }
                continue;
            }
            
            // must be whole note encrypted
            yield {
                featureType: 'WholeNote',
                fullPath: p,
                relativePath: relativePath,
                extension: ext,
                content: content
            }

        }

    }

}

const optPasswordList : yargs.Options  = {
    demandOption: true,
    alias: ['p', 'pw'],
    describe: 'passwords to use',
    type: 'array',
}

const optListingFormat : yargs.Options = {
    alias: 'f',
    describe: 'format of the listing',
    type: 'string',
    choices: [ 'default', 'table', 'json', 'csv'],
    default: 'default',
}



await yargs.default(hideBin(process.argv))
    .scriptName('mdenc')
    .usage( 'Usage: $0 [command] [options]' )

    .command( 'list', 'list all encrypted artifacts within the current directory', (yargs) => yargs.option( {
        format: optListingFormat
    } ), (argv) => new ListCommandHandler().argHandler(argv.format as string ) )
    
    .command(['test', 'check'], 'check that all notes can be decrypted with the given password list', (yargs) => yargs.option(  {
        passwords: optPasswordList,
        fails: {
            alias: ['f', 'fail'],
            describe: 'only list fails',
            type: 'boolean',
            default: false
        }
    } ), (argv) => new TestCommandHandler().argHandler( argv.passwords as string[], argv.fails ) )
    
    .command('decrypt', 'decrypt notes to plain text given a password list and an output directory',  (yargs) => yargs.option(  {
        passwords: optPasswordList,
        outdir: {
            alias: ['o', 'out', 'to'],
            describe: 'output directory',
            type: 'string',
            demandOption: true
        },
        dryrun: {
            alias: ['dr', 'dry'],
            describe: 'dry run',
            type: 'boolean',
            default: false
        }
    } ), (argv) => new DecryptCommandHandler().argHandler( argv.passwords as string[], argv.outdir, argv.dryrun !== false ) )
    
    .demandCommand()
    .help()
    .wrap( null )
    .example([
        ['$0 list', 'Processes all *.md and *.mdenc files and list any encrypted artifacts within the current directory'],
        ['$0 test --passwords pw1 pw2', 'check that all notes can be decrypted with the given password list'],
        ['$0 decrypt --pw pw1 pw2 --outdir \\path\\to\\output\\', 'decrypt notes to an output directory'],
      ])
    .parseAsync()
    .catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    })
;
 

