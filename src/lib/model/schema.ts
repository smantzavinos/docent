/**
 * JSON Schemas (draft-07) for docent models and profiles, schema v0.
 * `pnpm gen:schema` writes them to `schema/*.json` for editors and other tools.
 */

const id = { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_.:/-]*$' };
const text = { type: 'string' };
const textOrLines = { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] };
const divergence = {
	anyOf: [
		{ type: 'string' },
		{
			type: 'object',
			required: ['id'],
			additionalProperties: false,
			properties: { id: text, text }
		}
	]
};
const direction = { enum: ['right', 'down', 'left', 'up', 'auto'] };
const lineStyle = { enum: ['solid', 'dashed', 'dotted', 'long-dash', 'double'] };
const colour = { type: 'string', pattern: '^#[0-9a-fA-F]{3,8}$' };
const severity = { enum: ['error', 'warning', 'off'] };
const reason = { type: 'string', minLength: 1 };
const patternFit = { enum: ['full', 'partial'] };
const collapsedSpec = { anyOf: [{ const: 'all' }, { type: 'array', items: id }] };

const patternDef = {
	type: 'object',
	required: ['label', 'family'],
	additionalProperties: false,
	properties: {
		id,
		label: text,
		family: text,
		status: { enum: ['catalogued', 'proposed'] },
		icon: text,
		colour,
		catalog: text,
		description: text,
		code: { type: 'array', items: text },
		naming: {
			type: 'object',
			additionalProperties: false,
			properties: {
				suffix: { type: 'array', minItems: 1, items: text },
				forbidden: { type: 'array', minItems: 1, items: text },
				hint: text
			}
		}
	}
};

export const modelSchema = {
	$schema: 'http://json-schema.org/draft-07/schema#',
	$id: 'https://docent.dev/schema/v0/model.json',
	title: 'docent model (schema v0)',
	type: 'object',
	required: ['schemaVersion', 'title', 'views', 'elements'],
	additionalProperties: false,
	definitions: {
		sequenceItem: {
			anyOf: [
				{
					type: 'object',
					additionalProperties: false,
					properties: {
						id,
						type: { const: 'message' },
						relationship: id,
						from: id,
						to: id,
						style: { enum: ['call', 'async', 'return'] },
						label: text,
						data: text,
						details: textOrLines,
						enforcement: text,
						contract: id,
						change: text
					}
				},
				{
					type: 'object',
					required: ['type', 'label', 'steps'],
					additionalProperties: false,
					properties: {
						id,
						type: { enum: ['alt', 'opt', 'loop', 'par'] },
						label: text,
						steps: { type: 'array', minItems: 1, items: { $ref: '#/definitions/sequenceItem' } },
						branches: {
							type: 'array',
							minItems: 1,
							items: {
								type: 'object',
								required: ['steps'],
								additionalProperties: false,
								properties: {
									label: text,
									steps: { type: 'array', minItems: 1, items: { $ref: '#/definitions/sequenceItem' } }
								}
							}
						}
					}
				},
				{
					type: 'object',
					required: ['type', 'text'],
					additionalProperties: false,
					properties: {
						id,
						type: { const: 'note' },
						on: { anyOf: [id, { type: 'array', minItems: 1, items: id }] },
						kind: { enum: ['focus', 'risk', 'note', 'question'] },
						text
					}
				}
			]
		}
	},
	properties: {
		$schema: text,
		schemaVersion: { const: 1 },
		id: text,
		title: text,
		summary: text,
		profile: text,
		provenance: { type: 'object' },
		views: {
			type: 'array',
			minItems: 1,
			items: {
				type: 'object',
				required: ['id', 'kind', 'title'],
				additionalProperties: false,
				properties: {
					id,
					kind: text,
					title: text,
					subtitle: text,
					focus: { type: 'array', items: text },
					include: { type: 'array', items: id },
					exclude: { type: 'array', items: id },
					omitRelationships: { type: 'array', items: id },
					direction,
					fields: { enum: ['all', 'changed', 'none'] },
					collapsed: collapsedSpec,
					expanded: { type: 'array', items: id }
				}
			}
		},
		elements: {
			type: 'array',
			items: {
				type: 'object',
				required: ['id', 'kind', 'title'],
				additionalProperties: false,
				properties: {
					id,
					kind: text,
					parent: id,
					title: text,
					subtitle: text,
					changeSummary: text,
					details: textOrLines,
					pattern: { anyOf: [text, { type: 'null' }] },
					patternFit,
					bespoke: reason,
					patterns: { type: 'array', items: text },
					change: text,
					lifecycle: text,
					area: text,
					libraries: { type: 'array', items: id },
					version: text,
					fields: {
						type: 'array',
						items: {
							type: 'object',
							required: ['id'],
							additionalProperties: false,
							properties: { id: text, title: text, type: text, change: text, note: text }
						}
					},
					indexes: {
						type: 'array',
						items: {
							type: 'object',
							required: ['id', 'fields'],
							additionalProperties: false,
							properties: { id: text, fields: { type: 'array', items: text }, change: text }
						}
					},
					ties: {
						type: 'array',
						items: {
							type: 'object',
							required: ['fields'],
							additionalProperties: false,
							properties: {
								id: text,
								fields: { type: 'array', items: text, minItems: 2, maxItems: 2 },
								label: text,
								enforcement: text,
								change: text,
								divergence
							}
						}
					},
					parts: {
						type: 'array',
						items: {
							type: 'object',
							required: ['title'],
							additionalProperties: false,
							properties: { id, title: text, pattern: { anyOf: [text, { type: 'null' }] }, patternFit, bespoke: reason, change: text, code: { type: 'array', items: text } }
						}
					},
					divergence,
					implementedBy: { type: 'array', items: id },
					mappingLabel: text,
					code: { type: 'array', items: text },
					satisfies: { type: 'array', items: id },
					views: { type: 'array', items: id },
					revision: { enum: ['removed'] }
				}
			}
		},
		relationships: {
			type: 'array',
			items: {
				type: 'object',
				required: ['id', 'from', 'to', 'kind'],
				additionalProperties: false,
				properties: {
					id,
					from: id,
					to: id,
					kind: text,
					enforcement: text,
					change: text,
					label: text,
					details: textOrLines,
					contract: id,
					divergence,
					delta: { enum: ['added', 'removed'] },
					fromField: text,
					toField: text,
					satisfies: { type: 'array', items: id },
					views: { type: 'array', items: id },
					revision: { enum: ['removed'] }
				}
			}
		},
		contracts: {
			type: 'array',
			items: {
				type: 'object',
				required: ['id', 'clauses'],
				additionalProperties: false,
				properties: {
					id,
					title: text,
					change: text,
					clauses: { type: 'object', additionalProperties: text }
				}
			}
		},
		notes: {
			type: 'array',
			items: {
				type: 'object',
				required: ['text'],
				additionalProperties: false,
				properties: {
					id,
					on: id,
					kind: { enum: ['focus', 'risk', 'note', 'question'] },
					title: text,
					text,
					views: { type: 'array', items: id }
				}
			}
		},
		absences: {
			type: 'array',
			items: {
				type: 'object',
				required: ['id', 'text'],
				additionalProperties: false,
				properties: { id, parent: id, text, views: { type: 'array', items: id } }
			}
		},
		proposedPatterns: {
			type: 'array',
			items: { ...patternDef, required: ['id', 'label', 'family'] }
		},
		tours: {
			type: 'array',
			items: {
				type: 'object',
				required: ['id', 'title', 'steps'],
				additionalProperties: false,
				properties: {
					id,
					title: text,
					summary: text,
					scope: { enum: ['full', 'focused'] },
					audience: text,
					includeRequirementsStep: { type: 'boolean' },
					steps: {
						type: 'array',
						minItems: 1,
						items: {
							type: 'object',
							required: ['id', 'title', 'view'],
							additionalProperties: false,
							properties: {
								id,
								title: text,
								body: text,
								view: id,
								focus: { type: 'array', items: id },
								select: id,
								highlight: {
									type: 'object',
									additionalProperties: false,
									properties: {
										patterns: { type: 'array', items: id },
										change: { type: 'array', items: id },
										enforcement: { type: 'array', items: id },
										proposed: { type: 'boolean' },
										bespoke: { type: 'boolean' }
									}
								},
								path: {
									type: 'array',
									items: {
										anyOf: [
											id,
											{ type: 'object', required: ['jump'], additionalProperties: false, properties: { jump: { const: true }, text } }
										]
									}
								},
								notes: { type: 'array', items: id },
								dimOthers: { type: 'boolean' },
								onlyChanges: { type: 'boolean' },
								collapsed: collapsedSpec,
								expanded: { type: 'array', items: id },
								scenarios: { type: 'array', items: id },
								requirements: { type: 'array', items: id }
							}
						}
					}
				}
			}
		},
		sequences: {
			type: 'array',
			items: {
				type: 'object',
				required: ['id', 'title', 'steps'],
				additionalProperties: false,
				properties: {
					id,
					title: text,
					subtitle: text,
					focus: { type: 'array', items: text },
					view: id,
					participants: {
						type: 'array',
						items: {
							anyOf: [
								id,
								{
									type: 'object',
									required: ['element'],
									additionalProperties: false,
									properties: { element: id, label: text }
								}
							]
						}
					},
					collapsed: collapsedSpec,
					expanded: { type: 'array', items: id },
					steps: { type: 'array', minItems: 1, items: { $ref: '#/definitions/sequenceItem' } }
				}
			}
		},
		scenarios: {
			type: 'array',
			items: {
				type: 'object',
				required: ['id', 'title'],
				additionalProperties: false,
				properties: { id, title: text }
			}
		},
		requirements: {
			type: 'array',
			items: {
				type: 'object',
				required: ['id', 'title'],
				additionalProperties: false,
				properties: {
					id,
					title: text,
					kind: { enum: ['requirement', 'constraint', 'out-of-scope', 'assumption'] },
					origin: { enum: ['stated', 'derived'] },
					persistence: { enum: ['plan', 'durable'] },
					change: text,
					category: text,
					parent: text,
					parents: { type: 'array', items: text },
					target: text,
					externalId: text,
					source: text,
					details: textOrLines
				}
			}
		},
		plan: {
			type: 'object',
			additionalProperties: false,
			properties: {
				summary: text,
				steps: {
					type: 'array',
					items: {
						type: 'object',
						required: ['id', 'title'],
						additionalProperties: false,
						properties: {
							id,
							title: text,
							summary: text,
							details: textOrLines,
							dependsOn: { type: 'array', items: id },
							elements: { type: 'array', items: id },
							relationships: { type: 'array', items: id },
							contracts: { type: 'array', items: id },
							artifacts: { type: 'array', items: id },
							requirements: { type: 'array', items: id },
							tests: { type: 'array', items: id },
							doneWhen: { type: 'array', items: text }
						}
					}
				},
				artifacts: {
					type: 'array',
					items: {
						type: 'object',
						required: ['id', 'path'],
						additionalProperties: false,
						properties: {
							id,
							path: text,
							kind: { enum: ['migration', 'config', 'docs', 'requirement-doc', 'catalog', 'rule', 'profile', 'test-infra', 'ci', 'other'] },
							change: text,
							summary: text,
							details: textOrLines
						}
					}
				},
				tests: {
					type: 'array',
					items: {
						type: 'object',
						required: ['id', 'title'],
						additionalProperties: false,
						properties: {
							id,
							title: text,
							layer: { enum: ['unit', 'contract', 'integration', 'e2e', 'manual'] },
							spec: text,
							change: text,
							testCaseId: text,
							testNames: { type: 'array', items: text },
							verifies: { type: 'array', items: id },
							preconditions: { type: 'array', items: text },
							steps: {
								type: 'array',
								items: {
									anyOf: [
										text,
										{
											type: 'object',
											required: ['action'],
											additionalProperties: false,
											properties: {
												action: text,
												expect: text
											}
										}
									]
								}
							},
							asserts: { type: 'array', items: text },
							evidence: { type: 'array', items: text },
							details: textOrLines
						}
					}
				},
				gates: {
					type: 'array',
					items: {
						type: 'object',
						required: ['id', 'label', 'command'],
						additionalProperties: false,
						properties: {
							id,
							label: text,
							command: text,
							scope: { enum: ['step', 'plan', 'full'] },
							when: text
						}
					}
				}
			}
		},
		comments: {
			type: 'array',
			items: {
				type: 'object',
				required: ['id', 'target', 'status', 'body'],
				additionalProperties: false,
				properties: {
					id,
					target: {
						type: 'object',
						required: ['kind'],
						additionalProperties: false,
						properties: {
							kind: {
								enum: ['model', 'requirement', 'scenario', 'view', 'element', 'relationship', 'contract', 'sequence', 'tour', 'planStep', 'test', 'artifact', 'gate', 'note']
							},
							id: text,
							subId: text
						}
					},
					targetLabel: text,
					status: { enum: ['open', 'resolved'] },
					body: text,
					author: text,
					createdAt: text,
					resolvedAt: text,
					resolvedBy: text,
					resolution: text,
					replies: {
						type: 'array',
						items: {
							type: 'object',
							required: ['body'],
							additionalProperties: false,
							properties: {
								id,
								author: text,
								createdAt: text,
								body: text
							}
						}
					}
				}
			}
		}
	}
} as const;

const record = (value: Record<string, unknown>) => ({ type: 'object', additionalProperties: value });

export const profileSchema = {
	$schema: 'http://json-schema.org/draft-07/schema#',
	$id: 'https://docent.dev/schema/v0/profile.json',
	title: 'docent profile (schema v0)',
	type: 'object',
	required: ['profileVersion', 'id', 'title'],
	additionalProperties: false,
	properties: {
		$schema: text,
		profileVersion: { const: 0 },
		id: text,
		title: text,
		extends: text,
		replaces: {
			type: 'array',
			uniqueItems: true,
			items: { enum: ['elementKinds', 'patternFamilies', 'patterns', 'relationshipKinds', 'enforcement', 'changeStates', 'lifecycle', 'areas', 'views'] }
		},
		elementKinds: record({
			type: 'object',
			required: ['label'],
			additionalProperties: false,
			properties: {
				label: text,
				role: { enum: ['element', 'library'] },
				icon: text,
				area: text,
				parents: { type: 'array', items: text },
				category: { enum: ['container', 'code', 'data', 'product'] }
			}
		}),
		patternFamilies: record({
			type: 'object',
			required: ['label', 'icon', 'colour'],
			additionalProperties: false,
			properties: { label: text, icon: text, colour }
		}),
		patterns: record(patternDef),
		relationshipKinds: record({
			type: 'object',
			required: ['label', 'category'],
			additionalProperties: false,
			properties: {
				label: text,
				category: { enum: ['runtime', 'data', 'reference', 'trace', 'lifecycle'] },
				direction: { enum: ['forward', 'none', 'both'] },
				arrow: { enum: ['filled', 'open', 'diamond', 'none'] },
				enforcementRequired: { type: 'boolean' },
				colour,
				line: lineStyle
			}
		}),
		enforcement: record({
			type: 'object',
			required: ['label', 'colour', 'line'],
			additionalProperties: false,
			properties: { label: text, description: text, colour, line: lineStyle, width: { type: 'number' } }
		}),
		changeStates: record({
			type: 'object',
			required: ['label', 'style'],
			additionalProperties: false,
			properties: { label: text, style: { enum: ['new', 'modified', 'reused', 'removed'] }, badge: text }
		}),
		lifecycle: record({
			type: 'object',
			required: ['label', 'border', 'colour'],
			additionalProperties: false,
			properties: {
				label: text,
				border: { enum: ['solid', 'dashed'] },
				colour,
				fill: colour,
				glyph: { enum: ['lock', 'none'] }
			}
		}),
		areas: record({
			type: 'object',
			required: ['label', 'colour', 'fill'],
			additionalProperties: false,
			properties: { label: text, colour, fill: colour }
		}),
		views: record({
			type: 'object',
			required: ['label', 'corners', 'colour'],
			additionalProperties: false,
			properties: {
				label: text,
				corners: { enum: ['sharp', 'rounded'] },
				colour: {
					type: 'object',
					required: ['nodes', 'edges', 'meaning'],
					additionalProperties: false,
					properties: {
						nodes: { enum: ['area', 'pattern', 'none'] },
						edges: { enum: ['enforcement', 'kind', 'none'] },
						meaning: text
					}
				},
				forbidSiblingChains: { type: 'boolean' },
				direction
			}
		}),
		requirements: {
			type: 'object',
			additionalProperties: false,
			properties: {
				categories: record({
					type: 'object',
					required: ['label'],
					additionalProperties: false,
					properties: {
						label: text,
						idPattern: text,
						allowedParents: { type: 'array', items: text },
						verifiable: { type: 'boolean' }
					}
				}),
				store: {
					type: 'object',
					additionalProperties: false,
					properties: {
						kind: text,
						location: text,
						docs: text,
						applyHint: text
					}
				}
			}
		},
		rules: {
			type: 'object',
			additionalProperties: false,
			properties: {
				missingEnforcement: severity,
				missingChange: severity,
				siblingChains: severity,
				textBudget: severity,
				removedWithLiveEdges: severity,
				tourCoverage: severity,
				missingPattern: severity,
				unlinkedSequenceMessage: severity,
				requirementCoverage: severity,
				durableRequirementTarget: severity,
				requirementIdPattern: severity,
				requirementHierarchy: severity,
				illegalTestTrace: severity,
				planCoverage: severity,
				testCoverage: severity,
				missingChangeSummary: severity,
				patternNaming: severity,
				titleMaxChars: { type: 'integer' },
				subtitleMaxChars: { type: 'integer' },
				changeSummaryMaxChars: { type: 'integer' },
				labelMaxChars: { type: 'integer' },
				requirementMaxChars: { type: 'integer' }
			}
		},
		divergenceColour: colour
	}
} as const;
