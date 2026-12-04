var AIOrchestrator = Class.create();

AIOrchestrator.prototype = {

    initialize: function() {
    },


    /**
     * Main entry point for processing
     * a natural language user request.
     *
     * @param {String} query
     * @return {Object} standardized orchestration response
     */
    processRequest: function(query) {

        // --------------------------------------------------
        // 1. Initialize standardized response
        // --------------------------------------------------

        var response = {
            success: false,
            message: '',
            query: '',
            path: '',
            classification: null,
            nextAction: '',
            execution: null,
            requiresClarification: false,
            interactionSysId: ''
        };


        // --------------------------------------------------
        // 2. Validate input
        // --------------------------------------------------

        if (typeof query !== 'string' || !query.trim()) {

            response.message =
                'Please enter a request so I can help you.';

            response.requiresClarification = true;

            return response;
        }


        // --------------------------------------------------
        // 3. Normalize query
        // --------------------------------------------------

        query = query.trim();

        response.query = query;


        // --------------------------------------------------
        // 4. Initialize AI Interaction Logger
        // --------------------------------------------------

        var interactionLogger = null;
        var interactionSysId = '';
        try {
            try {
                interactionLogger = new AIInteractionLogger();


        // --------------------------------------------------
        // 5. Create initial AI Interaction record
        // --------------------------------------------------

                interactionSysId = interactionLogger.logInteraction({

                userQuery: query,

                status: 'new'

            });


        // --------------------------------------------------
        // 6. Store interaction Sys ID in response
        // --------------------------------------------------

                response.interactionSysId = interactionSysId || '';


        // --------------------------------------------------
        // 7. Mark interaction as processing
        // --------------------------------------------------

        if (interactionSysId) {

            interactionLogger.updateInteraction(
                interactionSysId,
                {
                    status: 'processing'
                }
            );

        }


            }
            catch (loggingError) {
                // Classification and execution can continue without the audit log.
            }

            // --------------------------------------------------
            // 8. Try the LLM first
            // --------------------------------------------------

            var llm = null;
            try {
                llm = new LLMClassifier().classify(query);
            }
            catch (classifierError) {
                // Treat an unavailable classifier as a provider failure.
            }


            // --------------------------------------------------
            // 9. Classify user request
            // --------------------------------------------------

            response.path = 'review';
            var classification;
            if (llm && llm.valid) {
                if (llm.confidence >= this._llmThreshold()) {
                    response.path = 'llm';
                    classification = {
                        matched: true,
                        intent: llm.category,
                        confidence: llm.confidence,
                        targetTable: '',
                        assignmentGroup: '',
                        priority: '',
                        category: '',
                        intentSysId: ''
                    };
                }
                else {
                    classification = { matched: false, intent: '', confidence: llm.confidence };
                }
            }
            else {
                classification = new IntentEngine().classify(query);
                if (classification.matched) {
                    response.path = 'rules_fallback';
                }
            }


            // --------------------------------------------------
            // 10. Store classification result
            // --------------------------------------------------

            response.classification =
                classification;

            if (interactionSysId) {
                interactionLogger.updateInteraction(interactionSysId, {
                    path: response.path,
                    latencyMs: llm ? llm.latencyMs : undefined,
                    inputTokens: llm ? llm.inputTokens : undefined,
                    outputTokens: llm ? llm.outputTokens : undefined,
                    model: llm ? llm.model : undefined
                });
            }


            // --------------------------------------------------
            // 11. Handle unknown / unmatched intent
            // --------------------------------------------------

            if (!classification.matched) {

                response.success = true;

                response.message =
                    "I've logged your request so a person can review it.";

                response.nextAction =
                    'REVIEW_INTENT';

                response.requiresClarification =
                    true;


                if (interactionSysId) {

                    interactionLogger.updateInteraction(
                        interactionSysId,
                        {

                            intent:
                                'unknown',

                            confidence:
                                classification.confidence || 0,

                            aiResponse:
                                response.message,

                            actionTaken:
                                'clarification_required',

                            status:
                                'completed'

                        }
                    );

                }


                return response;
            }


            // --------------------------------------------------
            // 12. Determine next action
            // --------------------------------------------------

            if (classification.intent === 'incident') {

                response.nextAction =
                    'CREATE_INCIDENT';
                this._setIncidentRouting(classification);

            }

            else if (classification.intent === 'clarification_needed') {

                response.nextAction =
                    'CLARIFY';

            }

            else {

                response.nextAction =
                    'REVIEW_INTENT';

            }


            // --------------------------------------------------
            // 13. Handle recognized intent without
            //     automated workflow
            // --------------------------------------------------

            if (response.nextAction !== 'CREATE_INCIDENT') {

                response.success = true;

                if (response.nextAction === 'CLARIFY') {
                    response.requiresClarification = true;
                    response.message =
                        'Which IT service or device do you need help with, and what would you like to do?';
                }
                else if (classification.intent === 'unsupported') {
                    response.message = 'Your request is outside the scope of IT support.';
                }
                else {
                    response.message =
                        'I identified your request as a ' +
                        classification.intent +
                        ' request, but no automated workflow is ' +
                        'currently configured for this intent.';
                }


                if (interactionSysId) {

                    interactionLogger.updateInteraction(
                        interactionSysId,
                        {

                            intent:
                                classification.intent,

                            confidence:
                                classification.confidence,

                            aiResponse:
                                response.message,

                            status:
                                'completed'

                        }
                    );

                }


                return response;
            }


            // --------------------------------------------------
            // 14. Initialize ActionExecutor
            // --------------------------------------------------

            var actionExecutor =
                new ActionExecutor();


            // --------------------------------------------------
            // 15. Execute selected action
            // --------------------------------------------------

            var executionResult =
                actionExecutor.execute(
                    response.nextAction,
                    query,
                    classification
                );


            // --------------------------------------------------
            // 16. Store execution result
            // --------------------------------------------------

            response.execution =
                executionResult;


            // --------------------------------------------------
            // 17. Handle execution failure
            // --------------------------------------------------

            if (!executionResult.success) {

                response.success = false;

                response.message =
                    executionResult.message ||
                    'The requested action could not be completed.';


                if (interactionSysId) {

                    interactionLogger.updateInteraction(
                        interactionSysId,
                        {

                            intent:
                                classification.intent,

                            confidence:
                                classification.confidence,

                            aiResponse:
                                response.message,

                            status:
                                'failed'

                        }
                    );

                }


                return response;
            }


            // --------------------------------------------------
            // 18. Handle successful Incident creation
            // --------------------------------------------------

            if (response.nextAction === 'CREATE_INCIDENT') {

                response.success = true;

                response.message =
                    'Your incident ' +
                    executionResult.recordNumber +
                    ' has been created successfully.';


                if (interactionSysId) {

                    interactionLogger.updateInteraction(
                        interactionSysId,
                        {

                            intent:
                                classification.intent,

                            confidence:
                                classification.confidence,

                            aiResponse:
                                response.message,

                            actionTaken:
                                'incident_created',

                            relatedIncident:
                                executionResult.recordSysId,

                            status:
                                'completed'

                        }
                    );

                }


                return response;
            }


            // --------------------------------------------------
            // 19. Handle successful Access Request creation
            //
            // This will be used once ActionExecutor supports
            // CREATE_ACCESS_REQUEST.
            // --------------------------------------------------

            if (response.nextAction === 'CREATE_ACCESS_REQUEST') {

                response.success = true;

                response.message =
                    'Your request ' +
                    executionResult.recordNumber +
                    ' has been created successfully.';


                if (interactionSysId) {

                    interactionLogger.updateInteraction(
                        interactionSysId,
                        {

                            intent:
                                classification.intent,

                            confidence:
                                classification.confidence,

                            aiResponse:
                                response.message,

                            actionTaken:
                                'request_created',

                            relatedRequest:
                                executionResult.recordSysId,

                            status:
                                'completed'

                        }
                    );

                }


                return response;
            }


            // --------------------------------------------------
            // 20. Generic successful execution fallback
            // --------------------------------------------------

            response.success = true;

            response.message =
                executionResult.message ||
                'The requested action was completed successfully.';


            if (interactionSysId) {

                interactionLogger.updateInteraction(
                    interactionSysId,
                    {

                        intent:
                            classification.intent,

                        confidence:
                            classification.confidence,

                        aiResponse:
                            response.message,

                        status:
                            'completed'

                    }
                );

            }


            return response;
        }

        catch (ex) {

            // --------------------------------------------------
            // 21. Handle unexpected orchestration failure
            // --------------------------------------------------

            try {
                gs.error('[EAWA AIOrchestrator] Request processing failed.');
            }
            catch (loggingError) {
                // Return the failure response even when system logging is unavailable.
            }


            response.success = false;

            response.message =
                'An unexpected error occurred while processing ' +
                'your request.';


            // --------------------------------------------------
            // Mark interaction as failed without letting the audit log throw.
            // --------------------------------------------------

            try {
                if (interactionLogger && interactionSysId) {

                interactionLogger.updateInteraction(
                    interactionSysId,
                    {

                        aiResponse:
                            response.message,

                        status:
                            'failed'

                    }
                );

            }


            }
            catch (loggingError) {
                // Preserve the standardized failure response.
            }
            return response;
        }
    },


    _llmThreshold: function() {
        var configured = String(gs.getProperty('x_2065059_enterp_0.llm.threshold', '0.8') || '').trim();
        var threshold = Number(configured);
        return configured && isFinite(threshold) && threshold >= 0 && threshold <= 1
            ? threshold
            : 0.8;
    },

    _setIncidentRouting: function(classification) {
        classification.targetTable = 'incident';
        var intent = new GlideRecord('x_2065059_enterp_0_intent_configuration');
        intent.addQuery('active', true);
        intent.addQuery('intent', 'incident');
        intent.orderBy('order');
        intent.setLimit(1);
        intent.query();
        if (intent.next()) {
            classification.assignmentGroup = intent.getValue('assignment_group') || '';
            classification.category = intent.getValue('category') || '';
            classification.intentSysId = classification.intentSysId || intent.getUniqueValue();
        }
    },

    type: 'AIOrchestrator'

};
