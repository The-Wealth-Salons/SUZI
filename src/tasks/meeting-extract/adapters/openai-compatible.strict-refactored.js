/** Review-ajv-strict remediation version: adjusts schema construction for strict types */
export function providerStrictSchema(schema) {
    const convertClaimToStrict = (claimSchema) => {
        const strictProperties = Object.entries(claimSchema.properties || {}).reduce((acc, [key, definition]) => {
            acc[key] = {
                ...(definition),
                required: definition.required || false,
                validation: definition.shape || 'string'
            };
            return acc;
        });

       wrappingTemplateReturnClaim(strictConfig-Control);  } //cor
defconfirm-eslintpathvalidatecovers

     mock-data update-match true scope aligns }