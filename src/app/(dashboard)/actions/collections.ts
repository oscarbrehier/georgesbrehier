"use server"

import { supabase } from "@/lib/supabase";
import { UI_LABELS } from "@/utils/constants";
import { createSlug } from "@/utils/utils";
import { captureException } from "@sentry/nextjs";
import { revalidatePath, revalidateTag } from "next/cache";

export interface CollectionUpdatePayload {
	title?: string;
	slug?: string;
	description?: string | null;
	is_default?: boolean;
	is_visible?: boolean;
	show_dimensions?: boolean;
	show_titles?: boolean;
	order?: number;
};

export interface CollectionFormState {
	success?: boolean;
	message?: string;
	error?: string;
};

export async function updateCollectionPositions(
	changes: { id: string; position: number; sectionId?: string }[]
): Promise<{ error: string | null }> {

	const { error } = await supabase.rpc("update_collection_positions", {
		payload: changes
	});

	if (error) {
		return { error: error.message };
	};

	const sectionIds = new Set(
		changes
			.map(c => c.sectionId)
			.filter((id): id is string => Boolean(id))
	);

	sectionIds.forEach((sectionId) => {
		revalidateTag(`section-${sectionId}-collections`, "max");
	});

	return { error: null };

};

export async function updateCollection(collectionId: string, data: Partial<CollectionUpdatePayload>): Promise<{ error: string | null }> {

	const { data: oldData } = await supabase
		.from("collections")
		.select("slug, section_id, is_default")
		.eq("id", collectionId)
		.single();

	if (!oldData) return { error: `${UI_LABELS.collection.capitalized} not found` };

	const isHiding = data.is_visible === false;
	const isUnsettingDefault = data.is_default === false && oldData.is_default === true;
	const isSettingAsDefault = data.is_default === true;

	if (isSettingAsDefault) {
		data.is_visible = true;
	};

	if ((isHiding && oldData.is_default) || isUnsettingDefault) {

		const { data: nextBest } = await supabase
			.from("collections")
			.select("id")
			.eq("section_id", oldData.section_id)
			.neq("id", collectionId)
			.order("is_visible", { ascending: false })
			.order("position", { ascending: true })
			.limit(1)
			.maybeSingle();

		if (nextBest) {

			await supabase
				.from("collections")
				.update({ is_default: true, is_visible: true })
				.eq("id", nextBest.id);

		} else {

			if (isUnsettingDefault && !isHiding) {
				return { error: `This is the only ${UI_LABELS.collection.singular}. It must remain the default so the section has a home page.` };
			};

			if (isHiding) {
				data.is_default = true;
			};

		};

	};

	// Only touch fields that were actually provided, since callers send partial updates
	const payload: CollectionUpdatePayload = { ...data };
	if (data.description !== undefined) {
		payload.description = data.description?.trim() || null;
	};
	if (data.title) {
		payload.slug = createSlug(data.title);
	};

	const { data: updatedCollection, error } = await supabase
		.from("collections")
		.update(payload)
		.eq("id", collectionId)
		.select("section_id, is_default, slug")
		.single();

	if (error) {

		if (error.code === '23505') {
			return {
				error: `A ${UI_LABELS.collection.singular} named "${payload.title}" already exists in this ${UI_LABELS.section.singular}. Please give this ${UI_LABELS.collection.singular} a different name.`
			};
    };

    captureException(new Error(`updateCollection Failed: ${error.message}`), {
      extra: { collectionId, payload, errorCode: error.code }
    });

		return { error: error.message };

	};

	const sectionId = updatedCollection.section_id;

	if (data.is_default === true || isUnsettingDefault || isHiding) {
		revalidateTag("site-home", "max");
	};

	revalidateTag(`section-${sectionId}-collections`, "max");
	revalidateTag(`collection-${collectionId}-metadata`, "max");

	if (oldData?.slug) revalidateTag(`lookup-collection-${oldData.slug}`, "max");
	if (updatedCollection.slug) revalidateTag(`lookup-collection-${updatedCollection.slug}`, "max");

	revalidatePath("/", "layout");
	revalidatePath("/");
	revalidatePath(`/dashboard/sections/${sectionId}`);

	return { error: null };

};

export async function createCollection({
	sectionId,
	title: rawTitle,
	description,
	is_default: userWantsDefault,
	show_dimensions = true,
	show_titles = true
}: {
	sectionId: string;
	title: string;
	description: string;
	is_default: boolean;
	show_dimensions?: boolean;
	show_titles?: boolean;
}) {

	if (!sectionId || !rawTitle) return { error: `${UI_LABELS.collection.capitalized} title and ${UI_LABELS.section.singular} ID are required.` };

	const { data: defaultCollection } = await supabase
		.from("collections")
		.select("id, is_visible")
		.eq("section_id", sectionId)
		.eq("is_default", true)
		.single();

	const hasVisibleDefault = defaultCollection && defaultCollection.is_visible;
	const shouldBeDefault = userWantsDefault || !hasVisibleDefault;

	const title = rawTitle.trim().toLocaleLowerCase();
	const payload = {
		title,
		slug: createSlug(title),
		section_id: sectionId,
		description: description?.trim() || null,
		is_default: shouldBeDefault,
		is_visible: true,
		show_dimensions,
		show_titles
	};

	if (shouldBeDefault && defaultCollection) {

		await supabase
			.from("collections")
			.update({ is_default: false })
			.eq("id", defaultCollection.id);

	};

	const { data: newCol, error: insertError } = await supabase
		.from("collections")
		.insert(payload)
		.select("is_default")
		.single();

	if (insertError) {

		if (insertError.code === "23505") {
			return { error: `A ${UI_LABELS.collection.singular} named "${rawTitle}" already exists in this ${UI_LABELS.section.singular}. Please give this ${UI_LABELS.collection.singular} a different name.` }
		};

		return { error: insertError.message };

	};

	const actualDefault = newCol.is_default;

	revalidateTag(`section-${sectionId}-collections`, "max");
	if (actualDefault) revalidateTag("site-home", "max");

	revalidatePath("/dashboard", "page");

	return {
		success: true,
		message: `Successfully created "${title}"${actualDefault ? ` as the ${UI_LABELS.section.singular} default` : ""}.`
	};

};

export async function setCollectionVisibility(collectionId: string, sectionId: string, visible: boolean) {

	const { error } = await supabase
		.from("collections")
		.update({ is_visible: visible })
		.eq("id", collectionId);

	revalidateTag(`section-${sectionId}-collections`, "max");
	revalidateTag(`collection-${collectionId}-gallery`, "max");

	if (error) throw new Error(error.message);

};

export async function deleteCollection(collectionId: string, sectionId: string): Promise<{ error: string | null }> {

	const { data: colToDelete } = await supabase
		.from("collections")
		.select("is_default, slug")
		.eq("id", collectionId)
		.single();

	if (!colToDelete) return { error: `${UI_LABELS.collection.capitalized} not found` };

	const { error: deleteError } = await supabase
		.from("collections")
		.delete()
		.eq("id", collectionId);

	if (deleteError) return { error: deleteError.message };

	if (colToDelete.is_default) {

		const { data: nextBest } = await supabase
			.from("collections")
			.select("id")
			.eq("section_id", sectionId)
			.order("is_visible", { ascending: false })
			.order("position", { ascending: true })
			.limit(1)
			.single();

		if (nextBest) {
			await supabase
				.from("collections")
				.update({ is_default: true })
				.eq("id", nextBest.id);
		};

		revalidateTag("site-home", "max");

	};

	revalidateTag(`section-${sectionId}-collections`, "max");
	revalidateTag(`lookup-collection-${colToDelete.slug}`, "max");
	revalidatePath(`/dashboard/sections/${sectionId}`);

	return { error: null };

};