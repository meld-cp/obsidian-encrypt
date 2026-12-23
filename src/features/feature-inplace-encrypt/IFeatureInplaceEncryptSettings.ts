export type MarkerStyle = 'full' | 'icons' | 'names';

export interface IFeatureInplaceEncryptSettings {
	expandToWholeLines: boolean;
	markerSearchLimit: number;
	showMarkerWhenReadingDefault: boolean;
	/** What encrypted text shows. Missing in settings saved by older versions, which means 'full'. */
	markerStyle?: MarkerStyle;
	/** Missing in settings saved by older versions, which means on. */
	markerNamesInCaps?: boolean;
}
