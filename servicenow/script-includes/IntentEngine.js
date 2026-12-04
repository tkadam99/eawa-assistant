var IntentEngine = Class.create();

IntentEngine.prototype = {

    initialize: function() {
    },

    classify: function(query) {

        // --------------------------------------------------
        // 1. Initialize default result
        // --------------------------------------------------

        var result = {
            matched: false,
            intent: '',
            confidence: 0,
            targetTable: '',
            assignmentGroup: '',
            priority: '',
            category: '',
            intentSysId: ''
        };


        // --------------------------------------------------
        // 2. Validate user input
        // --------------------------------------------------

        if (!query || !query.trim()) {
            return result;
        }


        // --------------------------------------------------
        // 3. Normalize the user's query
        // --------------------------------------------------

        query = query.toLowerCase().trim();


        // --------------------------------------------------
        // 4. Variables used to track best match
        // --------------------------------------------------

        var bestScore = 0;
        var bestRecord = null;


        // --------------------------------------------------
        // 5. Query active Intent Configuration records
        // --------------------------------------------------

        var intentGR = new GlideRecord(
            'x_2065059_enterp_0_intent_configuration'
        );

        intentGR.addQuery('active', true);

        // Lower order number = higher evaluation priority
        intentGR.orderBy('order');

        intentGR.query();


        // --------------------------------------------------
        // 6. Evaluate each Intent Configuration record
        // --------------------------------------------------

        while (intentGR.next()) {

            var keywords = intentGR.getValue('keywords');


            // Skip records without keywords
            if (!keywords) {
                continue;
            }


            // --------------------------------------------------
            // 7. Convert comma-separated keywords into array
            //
            // Example:
            //
            // vpn,
            // vpn issue,
            // vpn not working
            //
            // becomes:
            //
            // ["vpn", "vpn issue", "vpn not working"]
            // --------------------------------------------------

            var keywordList = keywords.split(',');

            var recordScore = 0;


            // --------------------------------------------------
            // 8. Compare each keyword against user query
            // --------------------------------------------------

            for (var i = 0; i < keywordList.length; i++) {

                var keyword = keywordList[i]
                    .trim()
                    .toLowerCase();


                // Ignore empty keywords
                if (!keyword) {
                    continue;
                }


                // --------------------------------------------------
                // 9. Check if keyword exists in user query
                // --------------------------------------------------

                if (query.indexOf(keyword) !== -1) {


                    // --------------------------------------------------
                    // Longer phrases receive higher scores
                    //
                    // "vpn"             = 1
                    // "vpn issue"       = 2
                    // "vpn not working" = 3
                    // --------------------------------------------------

                    var keywordScore =
                        keyword.split(/\s+/).length;


                    // Keep highest keyword score
                    if (keywordScore > recordScore) {

                        recordScore = keywordScore;

                    }

                }

            }


            // --------------------------------------------------
            // 10. Compare this record with current best match
            // --------------------------------------------------

            if (recordScore > bestScore) {

                bestScore = recordScore;

                bestRecord = {

                    sysId: intentGR.getUniqueValue(),

                    intent:
                        intentGR.getValue('intent'),

                    targetTable:
                        intentGR.getValue('target_table'),

                    assignmentGroup:
                        intentGR.getValue('assignment_group'),

                    priority:
                        intentGR.getValue('priority'),

                    category:
                        intentGR.getValue('category'),

                    minimumConfidence:
                        intentGR.getValue('minimum_confidence')

                };

            }

        }


        // --------------------------------------------------
        // 11. No matching Intent Configuration found
        // --------------------------------------------------

        if (!bestRecord) {

            return result;

        }


        // --------------------------------------------------
        // 12. Calculate MVP confidence
        //
        // This is a temporary deterministic confidence
        // calculation.
        //
        // Later, the LLM will provide more sophisticated
        // intent classification.
        // --------------------------------------------------

        var confidence = Math.min(
            0.95,
            0.60 + (bestScore * 0.10)
        );


        // --------------------------------------------------
        // 13. Read configured Minimum Confidence
        // --------------------------------------------------

        var minimumConfidence =
            parseFloat(
                bestRecord.minimumConfidence
            );


        // --------------------------------------------------
        // 14. Check Minimum Confidence threshold
        // --------------------------------------------------

        if (!isNaN(minimumConfidence) &&
            confidence < minimumConfidence) {

            return result;

        }


        // --------------------------------------------------
        // 15. Build final classification result
        // --------------------------------------------------

        result.matched = true;

        result.intent =
            bestRecord.intent;

        result.confidence =
            confidence;

        result.targetTable =
            bestRecord.targetTable;

        result.assignmentGroup =
            bestRecord.assignmentGroup;

        result.priority =
            bestRecord.priority;

        result.category =
            bestRecord.category;

        result.intentSysId =
            bestRecord.sysId;


        // --------------------------------------------------
        // 16. Return classification result
        // --------------------------------------------------

        return result;

    },


    type: 'IntentEngine'

};